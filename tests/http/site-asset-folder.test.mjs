// Managed Google Drive asset folder (#319).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { cookieHeader, cookiesFrom, startApp } from "./server.mjs";

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || null;
if (!dbUrl && process.env.CI) throw new Error("TEST_DATABASE_URL must be set in CI");

async function sql(text, values = []) {
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}

describe("managed site asset folder", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  let app;
  let cookie;
  let siteId;

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: {
        DATABASE_URL: dbUrl,
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      },
    });
    const start = await fetch(`${app.base}/api/auth/google`, { redirect: "manual" });
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    const res = await fetch(`${app.base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { cookie: cookieHeader(cookiesFrom(start)) },
    });
    cookie = `pf_session=${cookiesFrom(res).pf_session}`;
    await fetch(`${app.base}/api/site/theme`, { headers: { cookie } });
    const [site] = await sql("SELECT id FROM sites WHERE owner_sub = 'fake-sub'");
    siteId = site.id;
  });
  after(async () => {
    await app?.stop();
  });

  test("creating the asset folder without a bound Drive root fails and writes nothing", async () => {
    const res = await fetch(`${app.base}/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "POST",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.code, "root_folder_unbound");
    const rows = await sql("SELECT folder_id FROM site_asset_folders WHERE site_id = $1", [siteId]);
    assert.equal(rows.length, 0);
  });

  test("creates the folder inside the bound root and reuses it", async () => {
    const bound = await fetch(`${app.base}/api/site/root-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ folderId: "folderSiteRoot01" }),
    });
    assert.equal(bound.status, 200);

    const created = await fetch(`${app.base}/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "POST",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(created.status, 200);
    const body = await created.json();
    assert.equal(body.ok, true);
    assert.match(body.folderId, /^createdfolder/);
    const [row] = await sql("SELECT folder_id, owner_sub FROM site_asset_folders WHERE site_id = $1", [siteId]);
    assert.equal(row.folder_id, body.folderId);
    assert.equal(row.owner_sub, "fake-sub");

    const again = await fetch(`${app.base}/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "POST",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(again.status, 200);
    assert.equal((await again.json()).folderId, body.folderId);
  });

  test("a stored folder the caller cannot see asks a non-owner for Picker handoff", async () => {
    await sql("UPDATE site_asset_folders SET owner_sub = 'other-owner', folder_id = 'managedHidden01' WHERE site_id = $1", [siteId]);
    const res = await fetch(`${app.base}/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, { headers: { cookie } });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.code, "picker_handoff_required");
    assert.equal(body.folderId, "managedHidden01");
  });
});
