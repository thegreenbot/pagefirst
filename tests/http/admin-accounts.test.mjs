import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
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

function personalOrgId(sub) {
  return `org_${createHash("md5").update(sub).digest("hex")}`;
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

describe("admin accounts HTTP (#387)", () => {
  describe("signed-out caller", () => {
    let app;

    before(async () => {
      app = await startApp({ google: true, env: { PAGEFIRST_SYSTEM_ADMINS: "admin-sub-1" } });
    });

    after(async () => {
      await app?.stop();
    });

    test("returns 401 for API and 404 for page", async () => {
      const api = await fetch(`${app.base}/api/admin/accounts`, { redirect: "manual" });
      assert.equal(api.status, 401);
      const page = await fetch(`${app.base}/admin/accounts`, { redirect: "manual" });
      assert.equal(page.status, 404);
    });
  });

  describe("signed-in callers", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
    const tokenKey = randomBytes(32).toString("base64");

    before(async () => {
      await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    });

    describe("non-admin", () => {
      let app;
      let cookie;

      before(async () => {
        app = await startApp({
          google: true,
          env: {
            DATABASE_URL: dbUrl,
            TOKEN_ENCRYPTION_KEY: tokenKey,
            PAGEFIRST_SYSTEM_ADMINS: "other-admin-sub",
          },
        });
        cookie = await signIn(app.base);
      });

      after(async () => {
        await app?.stop();
      });

      test("returns 404 on API and page", async () => {
        const api = await fetch(`${app.base}/api/admin/accounts`, { redirect: "manual", headers: { cookie } });
        assert.equal(api.status, 404);
        const page = await fetch(`${app.base}/admin/accounts`, { redirect: "manual", headers: { cookie } });
        assert.equal(page.status, 404);
      });
    });

    describe("system admin", () => {
      let app;
      let cookie;

      before(async () => {
        app = await startApp({
          google: true,
          env: {
            DATABASE_URL: dbUrl,
            TOKEN_ENCRYPTION_KEY: tokenKey,
            PAGEFIRST_SYSTEM_ADMINS: "fake-sub",
          },
        });
        cookie = await signIn(app.base);

        // Seed free, Pro, and Team accounts plus sensitive rows that must not leak.
        await sql(
          `INSERT INTO users (sub, email) VALUES
             ('http-free', 'free@example.com'),
             ('http-pro', 'pro@example.com'),
             ('http-team', 'team@example.com'),
             ('http-viewer', 'viewer@example.com')
           ON CONFLICT (sub) DO NOTHING`,
        );

        const freeOrg = personalOrgId("http-free");
        const proOrg = personalOrgId("http-pro");
        const teamPersonal = personalOrgId("http-team");
        await sql(
          `INSERT INTO organizations (id, name, plan) VALUES
             ($1, 'Personal', 'free'),
             ($2, 'Personal', 'pro'),
             ($3, 'Personal', 'free'),
             ('org_http_team', 'HTTP Team', 'team')`,
          [freeOrg, proOrg, teamPersonal],
        );
        await sql(
          `INSERT INTO org_members (org_id, sub, role) VALUES
             ($1, 'http-free', 'owner'),
             ($2, 'http-pro', 'owner'),
             ($3, 'http-team', 'owner'),
             ('org_http_team', 'http-team', 'owner'),
             ('org_http_team', 'http-pro', 'editor'),
             ('org_http_team', 'http-viewer', 'viewer')`,
          [freeOrg, proOrg, teamPersonal],
        );
        await sql(
          `INSERT INTO org_billing (org_id, stripe_customer_id, stripe_subscription_id, status, plan, billing_interval, seats)
           VALUES
             ($1, 'cus_http_pro', 'sub_http_pro', 'active', 'pro', 'month', 1),
             ('org_http_team', 'cus_http_team', 'sub_http_team', 'past_due', 'team', 'year', 2)`,
          [proOrg],
        );
        await sql(
          `INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES
             ('site-http-pro', 'http-pro', $1, 'http-pro'),
             ('site-http-team', 'http-team', 'org_http_team', 'http-team')`,
          [proOrg],
        );
        await sql(
          `INSERT INTO site_domains (site_id, hostname, status, verification_token, grace_until)
           VALUES ('site-http-pro', 'pro.example.com', 'active', 'HTTP_VERIFY_SECRET', now() + interval '3 days')`,
        );
        await sql(
          "INSERT INTO google_tokens (sub, refresh_token_sealed) VALUES ('http-pro', 'HTTP_REFRESH_SECRET')",
        );
        await sql(
          `INSERT INTO api_keys (sub, name, key_prefix, key_hash, scopes, expires_at)
           VALUES ('http-pro', 'k', 'pf_x', 'HTTP_APIKEY_SECRET', '{pages:read}', now() + interval '1 day')`,
        );
      });

      after(async () => {
        await app?.stop();
      });

      test("lists accounts with plans, bounded pagination, search, no secrets, and audit row", async () => {
        const [{ max_id: since }] = await sql("SELECT COALESCE(max(id), 0)::text AS max_id FROM audit_events");

        const page = await fetch(`${app.base}/admin/accounts`, { redirect: "manual", headers: { cookie } });
        assert.equal(page.status, 200);
        const html = await page.text();
        assert.match(html, /Accounts/);
        assert.match(html, /System admin/);

        const res = await fetch(`${app.base}/api/admin/accounts?limit=500&offset=-3`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(res.status, 200);
        const raw = await res.text();
        for (const secret of ["HTTP_VERIFY_SECRET", "HTTP_REFRESH_SECRET", "HTTP_APIKEY_SECRET"]) {
          assert.ok(!raw.includes(secret), `leaked ${secret}`);
        }
        const body = JSON.parse(raw);
        assert.equal(body.limit, 100);
        assert.equal(body.offset, 0);
        assert.equal(body.total, 5);

        const bySub = new Map(body.accounts.map((a) => [a.sub, a]));
        assert.equal(bySub.get("http-free")?.plan, "free");
        assert.equal(bySub.get("http-pro")?.personalOrg?.plan, "pro");
        assert.equal(bySub.get("http-pro")?.inGracePeriod, true);
        assert.equal(bySub.get("http-team")?.plan, "team");
        assert.equal(bySub.get("http-team")?.subscriptionStatus, "past_due");
        assert.equal(bySub.get("http-team")?.orgs.find((o) => o.id === "org_http_team")?.seatCount, 2);

        const filtered = await fetch(`${app.base}/api/admin/accounts?q=team@example.com`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(filtered.status, 200);
        const filteredBody = await filtered.json();
        assert.equal(filteredBody.total, 1);
        assert.equal(filteredBody.accounts[0].sub, "http-team");

        const audits = await sql(
          "SELECT actor_sub, event, outcome, page_path FROM audit_events WHERE id > $1 AND event = 'admin.accounts.list' ORDER BY id",
          [since],
        );
        assert.equal(audits.length, 2);
        assert.equal(audits[0].actor_sub, "fake-sub");
        assert.equal(audits[0].outcome, "ok");
        assert.equal(audits[0].page_path, null);
        assert.equal(audits[1].page_path, "q:team@example.com");
      });
    });
  });
});
