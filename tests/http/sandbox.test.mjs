import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { cookieHeader, cookiesFrom, startApp } from "./server.mjs";

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || null;
if (!dbUrl && process.env.CI) throw new Error("TEST_DATABASE_URL must be set in CI");

describe("sandbox session reads", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  let app;
  let db;

  before(async () => {
    db = new pg.Client({ connectionString: dbUrl });
    await db.connect();
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: { DATABASE_URL: dbUrl, TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64") },
    });
  });

  after(async () => {
    await app?.stop();
    await db?.end();
  });

  async function signIn() {
    const oauth = await fetch(`${app.base}/api/auth/google`, { redirect: "manual" });
    const state = new URL(oauth.headers.get("location")).searchParams.get("state");
    const response = await fetch(`${app.base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { cookie: cookieHeader(cookiesFrom(oauth)) },
    });
    assert.ok(cookiesFrom(response).pf_session);
    return cookiesFrom(response).pf_session;
  }

  async function sandbox(cookie) {
    const response = await fetch(`${app.base}/sandbox`, { headers: { cookie: `pf_session=${cookie}` } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.headers.getSetCookie(), []);
    return response.text();
  }

  test("unknown sessions never initialize the schema", async () => {
    const html = await sandbox("unknown-session");
    assert.match(html, />Sign in to save and publish<\/a>/);
    const { rows } = await db.query("SELECT to_regclass('public.schema_migrations') AS migrations");
    assert.equal(rows[0].migrations, null);
  });

  test("sandbox keeps valid, idle and expired session rows unchanged", async () => {
    const idle = await signIn();
    const expired = await signIn();
    const hash = (id) => createHash("sha256").update(id).digest("hex");
    await db.query("UPDATE sessions SET last_seen_at = now() - interval '10 minutes' WHERE id_hash = $1", [hash(idle)]);
    await db.query("UPDATE sessions SET last_seen_at = now() - interval '10 days' WHERE id_hash = $1", [hash(expired)]);

    const sessions = () => db.query("SELECT * FROM sessions ORDER BY id_hash").then(({ rows }) => rows);
    const before = await sessions();
    // Signing in is audited; reading the sandbox must not add to that.
    const auditCount = async () => (await db.query("SELECT count(*)::int AS count FROM audit_events")).rows[0].count;
    const auditBefore = await auditCount();
    assert.doesNotMatch(await sandbox(idle), />Sign in to save and publish<\/a>/);
    assert.match(await sandbox(expired), />Sign in to save and publish<\/a>/);
    assert.deepEqual(await sessions(), before);
    assert.equal(await auditCount(), auditBefore, "audit_events");
    for (const table of ["previews", "sites", "site_pages", "page_snapshots", "page_imports"]) {
      const { rows } = await db.query(`SELECT count(*)::int AS count FROM ${table}`);
      assert.equal(rows[0].count, 0, table);
    }
  });
});
