import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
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

describe("marketing site dashboard visibility (#391)", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  const tokenKey = randomBytes(32).toString("base64");
  let app;
  let cookie;

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: { DATABASE_URL: dbUrl, TOKEN_ENCRYPTION_KEY: tokenKey, PAGEFIRST_SYSTEM_ADMINS: "fake-sub" },
    });
    cookie = await signIn(app.base);
  });

  after(async () => {
    await app?.stop();
  });

  test("warns when unowned, binds to admin, and renders on /library with working editor link", async () => {
    const beforeSites = await fetch(`${app.base}/api/admin/sites`, { headers: { cookie } });
    assert.equal(beforeSites.status, 200);
    assert.equal((await beforeSites.json()).marketingSiteUnowned, true);

    const adminPage = await fetch(`${app.base}/admin/sites`, { headers: { cookie } });
    assert.equal(adminPage.status, 200);

    const bind = await fetch(`${app.base}/api/admin/marketing-owner`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({}),
    });
    assert.equal(bind.status, 200);

    const afterSites = await fetch(`${app.base}/api/admin/sites`, { headers: { cookie } });
    assert.equal(afterSites.status, 200);
    const afterData = await afterSites.json();
    assert.equal(afterData.marketingSiteUnowned, false);
    const mkt = afterData.sites.find((s) => s.id === "site_pagefirst");
    assert.ok(mkt);
    assert.equal(mkt.label, "pagefirst.io (marketing)");

    await sql("INSERT INTO site_pages (site_id, file_id, path) VALUES ('site_pagefirst', 'docMkt001', 'index')");

    const library = await fetch(`${app.base}/library`, { headers: { cookie } });
    assert.equal(library.status, 200);
    const libraryHtml = await library.text();
    assert.ok(libraryHtml.includes("pagefirst.io (marketing)"), "expected marketing site label on /library");
    const liveHrefs = [...libraryHtml.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(
      liveHrefs.some((href) => {
        try {
          const parsed = new URL(href);
          return parsed.origin === "https://pagefirst.io" && parsed.pathname === "/";
        } catch {
          return false;
        }
      }),
      "expected live site URL https://pagefirst.io/ on /library",
    );
    assert.ok(libraryHtml.includes("/edit/docMkt001?siteId=site_pagefirst"), "expected editor link on /library");
    assert.equal(libraryHtml.includes("dashboard-page-actions"), false, "global Pages bar is gone");

    const editor = await fetch(`${app.base}/edit/docMkt001?siteId=site_pagefirst`, { headers: { cookie } });
    assert.equal(editor.status, 200);
    const editorHtml = await editor.text();
    assert.ok(editorHtml.includes("pagefirst.io (marketing)"), "editor shows the active site name");
  });
});
