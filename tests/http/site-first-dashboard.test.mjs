// Site-first dashboard actions and end-to-end siteId propagation (#440).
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

async function signIn(base) {
  const start = await fetch(`${base}/api/auth/google`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const res = await fetch(`${base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
    redirect: "manual",
    headers: { cookie: cookieHeader(cookiesFrom(start)) },
  });
  assert.equal(new URL(res.headers.get("location")).search, "", "sign-in succeeded");
  const session = cookiesFrom(res).pf_session;
  assert.ok(session, "session cookie set");
  return `pf_session=${session}`;
}

describe("site-first dashboard and siteId propagation", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  let app;
  let cookie;
  let personalId;
  let studioId;

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: {
        DATABASE_URL: dbUrl,
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        PAGEFIRST_SYSTEM_ADMINS: "fake-sub",
        PUBLISH_DOMAIN: "sites.example",
        CLOUDFLARE_ACCOUNT_ID: "acct",
        R2_BUCKET: "pagefirst-sites",
        R2_API_TOKEN: "fake-r2-token",
      },
    });
    cookie = await signIn(app.base);
    await fetch(`${app.base}/api/site/theme`, { headers: { cookie } });
    const [personal] = await sql("SELECT id FROM sites WHERE owner_sub = 'fake-sub' ORDER BY created_at, id LIMIT 1");
    personalId = personal.id;
    studioId = "site_studio_440";
    await sql("INSERT INTO organizations (id, name, plan) VALUES ('org_studio_440', 'Studio', 'pro')");
    await sql("INSERT INTO org_members (org_id, sub, role) VALUES ('org_studio_440', 'fake-sub', 'owner')");
    await sql("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ($1, 'fake-sub', 'org_studio_440', 'studio440')", [studioId]);
  });

  after(async () => {
    await app?.stop();
  });

  test("dashboard drops the global Pages bar and scopes actions to each site", async () => {
    const library = await fetch(`${app.base}/`, { headers: { cookie } });
    assert.equal(library.status, 200);
    const html = await library.text();
    assert.equal(html.includes("dashboard-page-actions"), false);
    assert.equal(html.includes("Browse all pages"), false);
    assert.match(html, /Personal site|Personal/);
    assert.match(html, /Studio/);
    assert.match(html, new RegExp(`/sites/${personalId}/pages`));
    assert.match(html, new RegExp(`/sites/${studioId}/pages`));
    assert.match(html, /New page in /);
  });

  test("legacy ?view=all does not open an unscoped library", async () => {
    const res = await fetch(`${app.base}/?view=all`, { headers: { cookie }, redirect: "manual" });
    assert.ok(res.status === 307 || res.status === 302 || res.status === 303);
    const location = res.headers.get("location") ?? "";
    assert.equal(location.includes("view=all"), false);
  });

  test("creating and publishing from Personal sends that site and never the other site", async () => {
    const created = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(personalId)}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ title: "Personal draft" }),
    });
    assert.equal(created.status, 201);
    const fileId = (await created.json()).page.fileId;
    assert.ok(fileId);

    const editor = await fetch(`${app.base}/edit/${encodeURIComponent(fileId)}?siteId=${encodeURIComponent(personalId)}`, { headers: { cookie } });
    assert.equal(editor.status, 200);
    const editorHtml = await editor.text();
    assert.match(editorHtml, /Personal site/);
    assert.match(editorHtml, new RegExp(`data-site-id="${personalId}"`));
    assert.equal(editorHtml.includes(`data-site-id="${studioId}"`), false);

    const published = await fetch(`${app.base}/api/pages/${encodeURIComponent(fileId)}/publish`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "X-Pagefirst-Site": personalId,
      },
      body: JSON.stringify({ public: true }),
    });
    assert.equal(published.status, 200);
    const body = await published.json();
    assert.equal(body.warning, undefined, body.warning);
    const [event] = await sql("SELECT site_id FROM audit_events WHERE event = 'page.publish' AND file_id = $1 ORDER BY id DESC LIMIT 1", [fileId]);
    assert.equal(event.site_id, personalId);
    assert.notEqual(event.site_id, studioId);
    const rows = await sql("SELECT site_id FROM site_pages WHERE file_id = $1", [fileId]);
    assert.deepEqual(rows.map((row) => row.site_id), [personalId]);
  });

  test("unauthorized siteId is 404 and a viewer cannot create a page", async () => {
    const unknown = await fetch(`${app.base}/api/site/pages?siteId=site_does_not_exist`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ title: "Nope" }),
    });
    assert.equal(unknown.status, 404);

    const editorUnknown = await fetch(`${app.base}/edit/doc1?siteId=site_does_not_exist`, { headers: { cookie } });
    assert.equal(editorUnknown.status, 404);

    const missing = await fetch(`${app.base}/api/pages/doc1/publish`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "X-Pagefirst-Site": "site_not_theirs_01",
      },
      body: JSON.stringify({ public: true }),
    });
    assert.equal(missing.status, 404);

    const badFormat = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent("../etc")}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ title: "Nope" }),
    });
    assert.equal(badFormat.status, 404, await badFormat.text());

    const [{ org_id }] = await sql("SELECT org_id FROM sites WHERE id = $1", [personalId]);
    await sql("UPDATE org_members SET role = 'viewer' WHERE org_id = $1 AND sub = 'fake-sub'", [org_id]);
    try {
      const viewerCreate = await fetch(`${app.base}/api/site/pages?siteId=${encodeURIComponent(personalId)}`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ title: "Viewer write" }),
      });
      assert.equal(viewerCreate.status, 403);
    } finally {
      await sql("UPDATE org_members SET role = 'owner' WHERE org_id = $1 AND sub = 'fake-sub'", [org_id]);
    }
  });
});
