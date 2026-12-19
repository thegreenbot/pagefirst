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

describe("admin account detail HTTP (#388)", () => {
  describe("signed-out caller", () => {
    let app;

    before(async () => {
      app = await startApp({ google: true, env: { PAGEFIRST_SYSTEM_ADMINS: "admin-sub-1" } });
    });

    after(async () => {
      await app?.stop();
    });

    test("returns 401 for API and 404 for page", async () => {
      const api = await fetch(`${app.base}/api/admin/accounts/detail-user`, { redirect: "manual" });
      assert.equal(api.status, 401);
      const page = await fetch(`${app.base}/admin/accounts/detail-user`, { redirect: "manual" });
      assert.equal(page.status, 404);
    });
  });

  describe("signed-in callers", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
    const tokenKey = randomBytes(32).toString("base64");
    const fakeStripeKey = "sk_test_fake_secret_never_return";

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
        const api = await fetch(`${app.base}/api/admin/accounts/detail-user`, { redirect: "manual", headers: { cookie } });
        assert.equal(api.status, 404);
        const page = await fetch(`${app.base}/admin/accounts/detail-user`, { redirect: "manual", headers: { cookie } });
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
            STRIPE_SECRET_KEY: fakeStripeKey,
          },
        });
        cookie = await signIn(app.base);

        await sql(
          `INSERT INTO users (sub, email, hd) VALUES
             ('detail-user', 'detail@example.com', 'acme.example'),
             ('detail-owner', 'owner@example.com', 'acme.example')`,
        );

        const pOrg = personalOrgId("detail-user");
        await sql(
          `INSERT INTO organizations (id, name, plan) VALUES
             ($1, 'Personal', 'pro'),
             ('org_detail_team', 'Acme Team', 'team')`,
          [pOrg],
        );
        await sql(
          `INSERT INTO org_members (org_id, sub, role) VALUES
             ($1, 'detail-user', 'owner'),
             ('org_detail_team', 'detail-owner', 'owner'),
             ('org_detail_team', 'detail-user', 'editor')`,
          [pOrg],
        );
        await sql(
          `INSERT INTO org_billing (org_id, stripe_customer_id, stripe_subscription_id, status, plan, billing_interval, seats, current_period_end)
           VALUES ($1, 'cus_detail_1', 'sub_detail_1', 'active', 'pro', 'month', 1, now() + interval '20 days')`,
          [pOrg],
        );
        await sql(
          `INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES
             ('site-detail-1', 'detail-user', $1, 'detail-site'),
             ('site-detail-team', 'detail-owner', 'org_detail_team', 'acme-site')`,
          [pOrg],
        );
        await sql(
          `INSERT INTO site_pages (site_id, file_id, path) VALUES
             ('site-detail-1', 'file-1', 'index'),
             ('site-detail-1', 'file-2', 'about')`,
        );
        await sql(
          `INSERT INTO publish_reservations (org_id, site_id, file_id, at) VALUES
             ($1, 'site-detail-1', 'file-1', now() - interval '1 hour'),
             ($1, 'site-detail-1', 'file-2', now() - interval '2 hours'),
             ($1, 'site-detail-1', 'file-1', now() - interval '48 hours')`,
          [pOrg],
        );
        await sql(
          `INSERT INTO site_domains (site_id, hostname, status, verification_token, grace_until) VALUES
             ('site-detail-1', 'detail.example.com', 'active', 'DETAIL_VERIFY_SECRET', now() + interval '10 days'),
             ('site-detail-1', 'old.example.com', 'removed', 'DETAIL_OLD_SECRET', null)`,
        );
        await sql(
          "INSERT INTO google_tokens (sub, refresh_token_sealed) VALUES ('detail-user', 'DETAIL_REFRESH_SECRET')",
        );
        await sql(
          `INSERT INTO api_keys (sub, name, key_prefix, key_hash, scopes, expires_at)
           VALUES ('detail-user', 'k', 'pf_x', 'DETAIL_APIKEY_SECRET', '{pages:read}', now() + interval '1 day')`,
        );
      });

      after(async () => {
        await app?.stop();
      });

      test("returns account detail on API and page, 404 for unknown/invalid sub, no secrets, and audits views", async () => {
        const [{ max_id: since }] = await sql("SELECT COALESCE(max(id), 0)::text AS max_id FROM audit_events");

        const apiRes = await fetch(`${app.base}/api/admin/accounts/detail-user`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(apiRes.status, 200);
        const rawApi = await apiRes.text();
        for (const secret of [fakeStripeKey, "DETAIL_VERIFY_SECRET", "DETAIL_OLD_SECRET", "DETAIL_REFRESH_SECRET", "DETAIL_APIKEY_SECRET"]) {
          assert.ok(!rawApi.includes(secret), `API leaked ${secret}`);
        }
        const detail = JSON.parse(rawApi);
        assert.equal(detail.account.sub, "detail-user");
        assert.equal(detail.account.email, "detail@example.com");
        assert.equal(detail.account.hd, "acme.example");
        assert.equal(detail.orgs.length, 2);
        const pOrg = detail.orgs[0];
        assert.equal(pOrg.isPersonal, true);
        assert.equal(pOrg.billing.stripeCustomerUrl, "https://dashboard.stripe.com/test/customers/cus_detail_1");
        assert.deepEqual(pOrg.usage, {
          livePages: 2,
          maxLivePages: 250,
          publishesToday: 2,
          maxPublishesPerDay: 500,
        });
        assert.equal(detail.sites.length, 2);
        assert.equal(detail.sites[0].domains.length, 1);
        assert.equal(detail.sites[0].domains[0].hostname, "detail.example.com");

        const pageRes = await fetch(`${app.base}/admin/accounts/detail-user`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(pageRes.status, 200);
        const html = await pageRes.text();
        for (const secret of [fakeStripeKey, "DETAIL_VERIFY_SECRET", "DETAIL_REFRESH_SECRET", "DETAIL_APIKEY_SECRET"]) {
          assert.ok(!html.includes(secret), `HTML leaked ${secret}`);
        }
        assert.match(html, /detail@example\.com/);
        assert.match(html, /acme\.example/);
        assert.match(html, /href="\/admin\/accounts"/);
        assert.ok(html.includes('href="https://dashboard.stripe.com/test/customers/cus_detail_1"'));
        assert.match(html, /href="\/admin\/sites\/site-detail-1"/);
        const renderedHostnames = [...html.matchAll(/<span class="text-ink">([^<]*)<\/span>/g)].map((match) => match[1]);
        assert.ok(
          renderedHostnames.some((hostname) => hostname === "detail.example.com"),
          "expected custom domain hostname on the account detail page",
        );
        assert.match(html, /2 \/ 250/);
        assert.match(html, /2 \/ 500/);

        const unknownApi = await fetch(`${app.base}/api/admin/accounts/unknown-sub`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(unknownApi.status, 404);

        const unknownPage = await fetch(`${app.base}/admin/accounts/unknown-sub`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(unknownPage.status, 404);

        const invalidApi = await fetch(`${app.base}/api/admin/accounts/bad!sub`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(invalidApi.status, 404);

        const invalidPage = await fetch(`${app.base}/admin/accounts/bad!sub`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(invalidPage.status, 404);

        const audits = await sql(
          "SELECT actor_sub, event, outcome, page_path FROM audit_events WHERE id > $1 AND event = 'admin.account.view' ORDER BY id",
          [since],
        );
        assert.equal(audits.length, 2);
        for (const row of audits) {
          assert.equal(row.actor_sub, "fake-sub");
          assert.equal(row.outcome, "ok");
          assert.equal(row.page_path, "account:detail-user");
        }
      });
    });
  });
});
