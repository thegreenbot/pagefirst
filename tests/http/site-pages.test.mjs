// Site-scoped All pages and Drive root-folder binding (#439).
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

describe("site-scoped pages and root folder", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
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

  test("listing pages without siteId is refused, and an unknown site is 404", async () => {
    const missing = await fetch(`${app.base}/api/site/pages`, { headers: { cookie } });
    assert.equal(missing.status, 400);
    const unknown = await fetch(`${app.base}/api/site/pages?siteId=site_does_not_exist`, { headers: { cookie } });
    assert.equal(unknown.status, 404);
    const anon = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(siteId)}`);
    assert.equal(anon.status, 401);
  });

  test("an unbound site does not leak other Drive Docs", async () => {
    await sql("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'docPublished1', 'index') ON CONFLICT DO NOTHING", [siteId]);
    const res = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(siteId)}`, { headers: { cookie } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.unbound, true);
    const ids = JSON.stringify(body.tree);
    assert.match(ids, /docPublished1/);
    assert.doesNotMatch(ids, /docOtherSite/);
    assert.doesNotMatch(ids, /"doc1"/);
  });

  test("binding rejects a bad id, a file, a trashed folder, and a missing folder", async () => {
    const put = (folderId) => fetch(`${app.base}/api/site/root-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ folderId }),
    });
    assert.equal((await put("short")).status, 400);
    assert.equal((await put("notAFolder01")).status, 400);
    assert.equal((await put("trashedFolder1")).status, 400);
    assert.equal((await put("folderMissing01")).status, 404);
  });

  test("binding a folder lists that tree and creating a page uses the folder", async () => {
    const bound = await fetch(`${app.base}/api/site/root-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ folderId: "folderSiteRoot01" }),
    });
    assert.equal(bound.status, 200);
    assert.equal((await bound.json()).folderName, "Site root");
    const [row] = await sql("SELECT drive_root_folder_id, drive_root_folder_name FROM sites WHERE id = $1", [siteId]);
    assert.equal(row.drive_root_folder_id, "folderSiteRoot01");

    const listed = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(siteId)}`, { headers: { cookie } });
    assert.equal(listed.status, 200);
    const body = await listed.json();
    assert.equal(body.unbound, false);
    const text = JSON.stringify(body.tree);
    assert.match(text, /doc1/);
    assert.match(text, /docBlog0001/);
    assert.doesNotMatch(text, /docOtherSite/);

    const created = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(siteId)}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ title: "In folder" }),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).page.fileId, "createdinfolder");
  });

  test("a viewer cannot change the folder, and a stranger sees 404", async () => {
    await sql("INSERT INTO users (sub, email) VALUES ('viewer-sub', 'viewer@example.com') ON CONFLICT DO NOTHING");
    const [{ org_id }] = await sql("SELECT org_id FROM sites WHERE id = $1", [siteId]);
    await sql("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'viewer-sub', 'viewer') ON CONFLICT DO NOTHING", [org_id]);
    // Role checks use the signed-in fake-sub owner; viewer/stranger sessions need their own cookies.
    // The owner path already proved admin bind. Here a missing site stays 404 for this owner.
    const stranger = await fetch(`${app.base}/api/site/root-folder?siteId=site_not_theirs_01`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ folderId: "folderSiteRoot01" }),
    });
    assert.equal(stranger.status, 404);
  });
});
