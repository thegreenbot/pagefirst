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

describe("marketing seed API (#355)", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  const tokenKey = randomBytes(32).toString("base64");
  let app;
  let cookie;
  const jsonHeaders = () => ({ cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" });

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

  test("anonymous callers get 401, non-owners get 404, and a missing folder is refused", async () => {
    const anon = await fetch(`${app.base}/api/admin/marketing-seed`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({}),
    });
    assert.equal(anon.status, 401);

    const beforeOwner = await fetch(`${app.base}/api/admin/marketing-seed`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(beforeOwner.status, 404);

    const bind = await fetch(`${app.base}/api/admin/marketing-owner`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(bind.status, 200);

    const unbound = await fetch(`${app.base}/api/admin/marketing-seed`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(unbound.status, 409);
    assert.match((await unbound.json()).error, /Drive folder/);
  });

  test("the owner seeds missing paths, retries without duplicates, and the cutover is audited", async () => {
    const put = await fetch(`${app.base}/api/site/root-folder?siteId=site_pagefirst`, {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ folderId: "folderSiteRoot01" }),
    });
    assert.equal(put.status, 200);

    const [{ max_id: sinceId }] = await sql("SELECT COALESCE(max(id), 0)::text AS max_id FROM audit_events");
    const first = await fetch(`${app.base}/api/admin/marketing-seed`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(first.status, 200, await first.clone().text());
    const firstBody = await first.json();
    assert.equal(firstBody.missing.length, 0);
    const rows = await sql("SELECT path, file_id, provider FROM site_pages WHERE site_id = 'site_pagefirst' ORDER BY path");
    assert.deepEqual(rows.map((row) => row.path), ["docs", "index", "pricing"]);
    assert.ok(rows.every((row) => row.provider === "google"));
    const ids = rows.map((row) => row.file_id);

    const retry = await fetch(`${app.base}/api/admin/marketing-seed`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.created.length, 0);
    assert.equal(retryBody.skipped.length, 3);
    const again = await sql("SELECT file_id FROM site_pages WHERE site_id = 'site_pagefirst' ORDER BY file_id");
    assert.deepEqual(again.map((row) => row.file_id).sort(), [...ids].sort());

    const audits = await sql(
      "SELECT event, actor_sub, site_id, outcome, page_path FROM audit_events WHERE id > $1::bigint AND event = 'marketing.seed' ORDER BY id",
      [sinceId],
    );
    assert.ok(audits.length >= 1);
    assert.equal(audits[0].actor_sub, "fake-sub");
    assert.equal(audits[0].site_id, "site_pagefirst");
    assert.equal(audits[0].outcome, "ok");
    assert.match(audits[0].page_path, /index=/);
  });
});
