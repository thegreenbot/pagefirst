import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { closeDatabase, query, upsertUser } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { personalOrgId } from "@/lib/tenant/orgs";
import {
  escapeLike,
  getAdminAccountDetail,
  isValidAccountSub,
  listAdminAccounts,
  MAX_ACCOUNTS_LIMIT,
  parsePagination,
  stripeCustomerDashboardUrl,
} from "./accounts";

const url = testDatabaseUrl();

describe("admin accounts helpers", () => {
  test("escapeLike escapes backslash, percent and underscore", () => {
    assert.equal(escapeLike("a_b%c\\d"), "a\\_b\\%c\\\\d");
    assert.equal(escapeLike("alice@example.com"), "alice@example.com");
  });

  test("parsePagination clamps bounds and rejects non-numeric input cleanly", () => {
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts")), { limit: 25, offset: 0 });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=500&offset=10")), { limit: 100, offset: 10 });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=0&offset=-5")), { limit: 1, offset: 0 });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=abc&offset=xyz")), { limit: 25, offset: 0 });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=1.5&offset=2.9")), { limit: 25, offset: 0 });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=999999999999999999999&offset=999999999999999999999")), {
      limit: 25,
      offset: 0,
    });
    assert.deepEqual(parsePagination(new URL("http://localhost/api/admin/accounts?limit=10"), 5, 8), { limit: 8, offset: 0 });
  });
});

describe("listAdminAccounts", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });

  beforeEach(async () => {
    await query("DELETE FROM organizations");
    await query("DELETE FROM users");
  });

  after(async () => {
    await closeDatabase();
  });

  async function seedFixture() {
    await upsertUser("free-sub", "free@example.com");
    await upsertUser("pro-sub", "pro@example.com");
    await upsertUser("team-sub", "team@example.com");
    await upsertUser("viewer-sub", "viewer@example.com");
    await upsertUser("grace-sub", "grace@example.com");
    await upsertUser("wild-sub", "a_b%c@example.com");
    await upsertUser("plain-sub", "axbyc@example.com");

    // Free account with personal org and one site.
    const freeOrg = personalOrgId("free-sub");
    await query("INSERT INTO organizations (id, name, plan) VALUES ($1, 'Personal', 'free')", [freeOrg]);
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'free-sub', 'owner')", [freeOrg]);
    await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site-free', 'free-sub', $1, 'free-site')", [freeOrg]);

    // Pro account with active subscription.
    const proOrg = personalOrgId("pro-sub");
    await query("INSERT INTO organizations (id, name, plan) VALUES ($1, 'Personal', 'pro')", [proOrg]);
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'pro-sub', 'owner')", [proOrg]);
    await query(
      `INSERT INTO org_billing (org_id, stripe_customer_id, stripe_subscription_id, status, plan, billing_interval, seats, current_period_end)
       VALUES ($1, 'cus_pro_1', 'sub_pro_1', 'active', 'pro', 'month', 1, now() + interval '30 days')`,
      [proOrg],
    );
    await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site-pro', 'pro-sub', $1, 'pro-site')", [proOrg]);

    // Team account with free personal org + past_due Team org (3 paid seats + 1 viewer).
    const teamPersonal = personalOrgId("team-sub");
    await query("INSERT INTO organizations (id, name, plan) VALUES ($1, 'Personal', 'free'), ('org_team_1', 'Acme Team', 'team')", [teamPersonal]);
    await query(
      `INSERT INTO org_members (org_id, sub, role) VALUES
         ($1, 'team-sub', 'owner'),
         ('org_team_1', 'team-sub', 'owner'),
         ('org_team_1', 'pro-sub', 'admin'),
         ('org_team_1', 'free-sub', 'editor'),
         ('org_team_1', 'viewer-sub', 'viewer')`,
      [teamPersonal],
    );
    await query(
      `INSERT INTO org_billing (org_id, stripe_customer_id, stripe_subscription_id, status, plan, billing_interval, seats, current_period_end)
       VALUES ('org_team_1', 'cus_team_1', 'sub_team_1', 'past_due', 'team', 'year', 3, now() + interval '5 days')`,
    );
    await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site-team', 'pro-sub', 'org_team_1', 'team-site')");

    // Account with domain grace period active (canceled billing, reverted to free).
    const graceOrg = personalOrgId("grace-sub");
    await query("INSERT INTO organizations (id, name, plan) VALUES ($1, 'Personal', 'free')", [graceOrg]);
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'grace-sub', 'owner')", [graceOrg]);
    await query(
      `INSERT INTO org_billing (org_id, stripe_customer_id, status, plan)
       VALUES ($1, 'cus_grace_1', 'canceled', 'pro')`,
      [graceOrg],
    );
    await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site-grace', 'grace-sub', $1, 'grace-site')", [graceOrg]);
    await query(
      `INSERT INTO site_domains (site_id, hostname, status, verification_token, grace_until)
       VALUES ('site-grace', 'grace.example.com', 'active', 'SECRET_VERIFY_TOKEN_XYZ', now() + interval '7 days')`,
    );

    // Seed secret rows that must NEVER leak.
    await query(
      "INSERT INTO google_tokens (sub, refresh_token_sealed, access_token_sealed) VALUES ('pro-sub', 'SECRET_REFRESH_TOKEN', 'SECRET_ACCESS_TOKEN')",
    );
    await query("INSERT INTO sessions (id_hash, sub) VALUES ('SECRET_SESSION_HASH', 'pro-sub')");
    await query(
      `INSERT INTO api_keys (sub, name, key_prefix, key_hash, scopes, expires_at)
       VALUES ('pro-sub', 'test', 'pf_secret', 'SECRET_API_KEY_HASH', '{pages:read}', now() + interval '10 days')`,
    );
  }

  test("returns plans, billing statuses, non-viewer seat counts, grace flags, and zero secrets", async () => {
    await seedFixture();
    const result = await listAdminAccounts({ limit: 500, offset: 0 });
    assert.equal(result.limit, MAX_ACCOUNTS_LIMIT);
    assert.equal(result.total, 7);

    const bySub = new Map(result.accounts.map((a) => [a.sub, a]));

    const free = bySub.get("free-sub")!;
    // free-sub is an editor in org_team_1, so highest effective plan is team and it sees site-free + site-team.
    assert.equal(free.personalOrg?.plan, "free");
    assert.equal(free.personalOrg?.status, null);
    assert.equal(free.plan, "team");
    assert.equal(free.siteCount, 2);

    const viewer = bySub.get("viewer-sub")!;
    assert.equal(viewer.personalOrg, null);
    const viewerTeam = viewer.orgs.find((o) => o.id === "org_team_1")!;
    assert.equal(viewerTeam.role, "viewer");
    assert.equal(viewerTeam.seatCount, 3, "viewer must be excluded from paid seat count");

    const pro = bySub.get("pro-sub")!;
    assert.equal(pro.personalOrg?.plan, "pro");
    assert.equal(pro.personalOrg?.status, "active");
    assert.equal(pro.personalOrg?.seatCount, 1);

    const team = bySub.get("team-sub")!;
    assert.equal(team.plan, "team");
    assert.equal(team.subscriptionStatus, "past_due");
    assert.equal(team.inGracePeriod, true);
    assert.equal(team.personalOrg?.plan, "free");
    const teamOrg = team.orgs.find((o) => o.id === "org_team_1")!;
    assert.equal(teamOrg.seatCount, 3);
    assert.equal(teamOrg.billingStatus, "past_due");
    assert.equal(teamOrg.inGracePeriod, true);
    assert.equal(team.siteCount, 1);

    const grace = bySub.get("grace-sub")!;
    assert.equal(grace.plan, "free");
    assert.equal(grace.subscriptionStatus, "canceled");
    assert.equal(grace.inGracePeriod, true);

    const serialized = JSON.stringify(result);
    for (const secret of [
      "SECRET_REFRESH_TOKEN",
      "SECRET_ACCESS_TOKEN",
      "SECRET_SESSION_HASH",
      "SECRET_API_KEY_HASH",
      "SECRET_VERIFY_TOKEN_XYZ",
    ]) {
      assert.ok(!serialized.includes(secret), `response leaked ${secret}`);
    }
  });

  test("standalone free account reports free plan and null status", async () => {
    await upsertUser("solo-free", "solo@example.com");
    const orgId = personalOrgId("solo-free");
    await query("INSERT INTO organizations (id, name, plan) VALUES ($1, 'Personal', 'free')", [orgId]);
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'solo-free', 'owner')", [orgId]);
    await query("INSERT INTO sites (id, owner_sub, org_id) VALUES ('site-solo', 'solo-free', $1)", [orgId]);

    const result = await listAdminAccounts({ q: "solo@example.com" });
    assert.equal(result.total, 1);
    assert.equal(result.accounts[0]!.plan, "free");
    assert.equal(result.accounts[0]!.subscriptionStatus, null);
    assert.equal(result.accounts[0]!.inGracePeriod, false);
    assert.equal(result.accounts[0]!.siteCount, 1);
  });

  test("escapes LIKE wildcards in search queries and paginates deterministically", async () => {
    await seedFixture();

    const wild = await listAdminAccounts({ q: "a_b%c" });
    assert.equal(wild.total, 1);
    assert.equal(wild.accounts[0]!.sub, "wild-sub");

    const bySub = await listAdminAccounts({ q: "TEAM-SUB" });
    assert.equal(bySub.total, 1);
    assert.equal(bySub.accounts[0]!.sub, "team-sub");

    const page1 = await listAdminAccounts({ limit: 3, offset: 0 });
    const page2 = await listAdminAccounts({ limit: 3, offset: 3 });
    const page3 = await listAdminAccounts({ limit: 3, offset: 6 });
    assert.equal(page1.total, 7);
    assert.equal(page1.accounts.length, 3);
    assert.equal(page2.accounts.length, 3);
    assert.equal(page3.accounts.length, 1);
    const seen = new Set([...page1.accounts, ...page2.accounts, ...page3.accounts].map((a) => a.sub));
    assert.equal(seen.size, 7);
  });

  test("isValidAccountSub accepts safe ids and rejects unsafe ones", () => {
    assert.equal(isValidAccountSub("abc_123-XYZ"), true);
    assert.equal(isValidAccountSub(""), false);
    assert.equal(isValidAccountSub("a".repeat(65)), false);
    assert.equal(isValidAccountSub("bad!sub"), false);
    assert.equal(isValidAccountSub("../admin"), false);
  });

  test("stripeCustomerDashboardUrl uses test/ only for sk_test_ keys and never leaks the key", () => {
    const previous = process.env.STRIPE_SECRET_KEY;
    try {
      delete process.env.STRIPE_SECRET_KEY;
      assert.equal(stripeCustomerDashboardUrl("cus_live123"), "https://dashboard.stripe.com/customers/cus_live123");

      process.env.STRIPE_SECRET_KEY = "sk_live_secret_value";
      assert.equal(stripeCustomerDashboardUrl("cus_live123"), "https://dashboard.stripe.com/customers/cus_live123");

      process.env.STRIPE_SECRET_KEY = "sk_test_secret_value";
      assert.equal(stripeCustomerDashboardUrl("cus_test/123"), "https://dashboard.stripe.com/test/customers/cus_test%2F123");
    } finally {
      if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previous;
    }
  });

  test("getAdminAccountDetail returns null for unknown sub and full non-secret detail for seeded account", async () => {
    assert.equal(await getAdminAccountDetail("does-not-exist"), null);

    await seedFixture();
    await query("UPDATE users SET hd = 'acme.example' WHERE sub = 'pro-sub'");
    await query("INSERT INTO organizations (id, name, plan) VALUES ('org_ent_1', 'Ent Corp', 'enterprise')");
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ('org_ent_1', 'pro-sub', 'admin')");
    await query(
      `INSERT INTO site_pages (site_id, file_id, path) VALUES
         ('site-pro', 'file-1', 'index'),
         ('site-pro', 'file-2', 'pricing')`,
    );
    const proOrg = personalOrgId("pro-sub");
    await query(
      `INSERT INTO publish_reservations (org_id, site_id, file_id, at) VALUES
         ($1, 'site-pro', 'file-1', now() - interval '30 minutes'),
         ($1, 'site-pro', 'file-2', now() - interval '25 hours')`,
      [proOrg],
    );
    await query(
      `INSERT INTO site_domains (site_id, hostname, status, verification_token, grace_until) VALUES
         ('site-pro', 'pro.example.com', 'active', 'SECRET_DOMAIN_TOKEN_PRO', now() + interval '14 days'),
         ('site-pro', 'removed.example.com', 'removed', 'SECRET_REMOVED_TOKEN', null)`,
    );

    const previousKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_never_leak_me";
    try {
      const detail = await getAdminAccountDetail("pro-sub");
      assert.ok(detail);
      assert.equal(detail.account.sub, "pro-sub");
      assert.equal(detail.account.email, "pro@example.com");
      assert.equal(detail.account.hd, "acme.example");

      assert.equal(detail.orgs.length, 3);
      const personal = detail.orgs[0]!;
      assert.equal(personal.isPersonal, true);
      assert.equal(personal.plan, "pro");
      assert.equal(personal.billing?.stripeCustomerId, "cus_pro_1");
      assert.equal(personal.billing?.stripeCustomerUrl, "https://dashboard.stripe.com/test/customers/cus_pro_1");
      assert.deepEqual(personal.usage, {
        livePages: 2,
        maxLivePages: 250,
        publishesToday: 1,
        maxPublishesPerDay: 500,
      });

      const team = detail.orgs.find((o) => o.id === "org_team_1")!;
      assert.equal(team.role, "admin");
      assert.equal(team.seatCount, 3);

      const enterprise = detail.orgs.find((o) => o.id === "org_ent_1")!;
      assert.equal(enterprise.plan, "enterprise");
      assert.equal(enterprise.billing, null);
      assert.deepEqual(enterprise.usage, {
        livePages: 0,
        maxLivePages: null,
        publishesToday: 0,
        maxPublishesPerDay: null,
      });

      assert.equal(detail.sites.length, 2);
      const sitePro = detail.sites.find((s) => s.id === "site-pro")!;
      assert.equal(sitePro.isOwner, true);
      assert.equal(sitePro.role, "owner");
      assert.equal(sitePro.pageCount, 2);
      assert.equal(sitePro.domains.length, 1);
      assert.equal(sitePro.domains[0]!.hostname, "pro.example.com");
      assert.ok(sitePro.domains[0]!.graceUntil);

      const siteTeam = detail.sites.find((s) => s.id === "site-team")!;
      assert.equal(siteTeam.isOwner, true);
      assert.equal(siteTeam.role, "admin");

      const serialized = JSON.stringify(detail);
      for (const secret of [
        "sk_test_never_leak_me",
        "SECRET_DOMAIN_TOKEN_PRO",
        "SECRET_REMOVED_TOKEN",
        "SECRET_REFRESH_TOKEN",
        "SECRET_ACCESS_TOKEN",
        "SECRET_SESSION_HASH",
        "SECRET_API_KEY_HASH",
      ]) {
        assert.ok(!serialized.includes(secret), `detail leaked ${secret}`);
      }
    } finally {
      if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousKey;
    }
  });
});
