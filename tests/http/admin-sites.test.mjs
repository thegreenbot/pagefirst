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

describe("admin sites API and page (#389)", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  const tokenKey = randomBytes(32).toString("base64");

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  });

  test("gates signed-out and non-admin callers with 401/404", async () => {
    const app = await startApp({
      google: true,
      env: { DATABASE_URL: dbUrl, TOKEN_ENCRYPTION_KEY: tokenKey, PAGEFIRST_SYSTEM_ADMINS: "someone-else" },
    });
    try {
      assert.equal((await fetch(`${app.base}/api/admin/sites`)).status, 401);
      assert.equal((await fetch(`${app.base}/admin/sites`)).status, 404);
      const cookie = await signIn(app.base);
      assert.equal((await fetch(`${app.base}/api/admin/sites`, { headers: { cookie } })).status, 404);
      assert.equal((await fetch(`${app.base}/admin/sites`, { headers: { cookie } })).status, 404);
    } finally {
      await app.stop();
    }
  });

  test("lists normal, blocked, and unowned sites with anomalies and audits admin.sites.list", async () => {
    const app = await startApp({
      google: true,
      env: { DATABASE_URL: dbUrl, TOKEN_ENCRYPTION_KEY: tokenKey, PAGEFIRST_SYSTEM_ADMINS: "fake-sub" },
    });
    try {
      const cookie = await signIn(app.base);
      await sql("INSERT INTO users (sub, email) VALUES ('u-normal', 'normal@example.test') ON CONFLICT (sub) DO NOTHING");
      await sql("INSERT INTO organizations (id, name, plan) VALUES ('org-normal', 'Normal Org', 'free') ON CONFLICT (id) DO NOTHING");
      await sql("INSERT INTO org_members (org_id, sub, role) VALUES ('org-normal', 'u-normal', 'owner') ON CONFLICT DO NOTHING");
      await sql(
        `INSERT INTO sites (id, owner_sub, org_id, subdomain, blocked_at, blocked_reason, blocked_by)
         VALUES
           ('site-normal', 'u-normal', 'org-normal', 'normal', NULL, NULL, NULL),
           ('site-blocked', 'u-normal', 'org-normal', 'blocked', now(), 'abuse', 'fake-sub'),
           ('site-unowned', NULL, NULL, 'unowned', NULL, NULL, NULL)`,
      );
      await sql(
        `INSERT INTO site_domains (site_id, hostname, status, verification_token)
         VALUES ('site-normal', 'normal.example', 'active', 'secret-token-value')`,
      );
      const [{ max_id: sinceId }] = await sql("SELECT COALESCE(max(id), 0)::text AS max_id FROM audit_events");

      const page = await fetch(`${app.base}/admin/sites`, { headers: { cookie } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Sites/);

      const res = await fetch(`${app.base}/api/admin/sites`, { headers: { cookie } });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes("secret-token-value"), false);
      const data = JSON.parse(text);
      assert.equal(data.total, 3);
      const byId = Object.fromEntries(data.sites.map((s) => [s.id, s]));
      assert.deepEqual(byId["site-normal"].anomalies, []);
      assert.equal(byId["site-blocked"].blocked.reason, "abuse");
      assert.deepEqual(byId["site-unowned"].anomalies, ["no_owner", "no_org"]);

      const audits = await sql(
        "SELECT event, actor_sub, outcome FROM audit_events WHERE id > $1::bigint AND event = 'admin.sites.list'",
        [sinceId],
      );
      assert.equal(audits.length, 1);
      assert.equal(audits[0].actor_sub, "fake-sub");
      assert.equal(audits[0].outcome, "ok");
    } finally {
      await app.stop();
    }
  });
});
