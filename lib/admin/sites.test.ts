import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, migrate, query } from "@/lib/db/client";
import { MIGRATIONS } from "@/lib/db/migrations";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { Client } from "pg";
import { detectSiteAnomalies, escapeLike, listAdminSites, parsePagination } from "./sites";

const url = testDatabaseUrl();

describe("admin sites helpers", () => {
  test("detectSiteAnomalies flags missing owner, missing user, never signed in, and missing org", () => {
    assert.deepEqual(
      detectSiteAnomalies({ ownerSub: null, userExists: false, userEmail: null, orgId: null, orgExists: false }),
      ["no_owner", "no_org"],
    );
    assert.deepEqual(
      detectSiteAnomalies({ ownerSub: "ghost", userExists: false, userEmail: null, orgId: "org_1", orgExists: true }),
      ["owner_missing_user"],
    );
    assert.deepEqual(
      detectSiteAnomalies({ ownerSub: "stub", userExists: true, userEmail: null, orgId: "org_1", orgExists: true }),
      ["owner_never_signed_in"],
    );
    assert.deepEqual(
      detectSiteAnomalies({ ownerSub: "ok", userExists: true, userEmail: "ok@example.test", orgId: "org_1", orgExists: false }),
      ["no_org"],
    );
    assert.deepEqual(
      detectSiteAnomalies({ ownerSub: "ok", userExists: true, userEmail: "ok@example.test", orgId: "org_1", orgExists: true }),
      [],
    );
  });

  test("escapeLike escapes %, _, and backslash", () => {
    assert.equal(escapeLike("100%_a\\b"), "100\\%\\_a\\\\b");
  });

  test("parsePagination clamps limit and offset", () => {
    assert.deepEqual(parsePagination({}), { limit: 50, offset: 0 });
    assert.deepEqual(parsePagination({ limit: "999", offset: "-5" }), { limit: 100, offset: 0 });
    assert.deepEqual(parsePagination({ limit: "0", offset: "12" }), { limit: 1, offset: 12 });
    assert.deepEqual(parsePagination({ limit: "25", offset: "50" }), { limit: 25, offset: 50 });
  });
});

describe("admin sites Postgres", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
    await migrate();
  });
  beforeEach(async () => {
    await query("TRUNCATE site_domains, site_pages, sites, org_members, organizations, users CASCADE");
  });
  after(closeDatabase);

  test("lists normal, blocked, and unowned sites with anomalies and never exposes verification_token", async () => {
    await query("INSERT INTO users (sub, email) VALUES ('u1', 'owner@example.test'), ('u2', NULL)");
    await query("INSERT INTO organizations (id, name, plan) VALUES ('org_1', 'Acme', 'pro')");
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ('org_1', 'u1', 'owner'), ('org_1', 'u2', 'editor')");
    await query(
      `INSERT INTO sites (id, owner_sub, org_id, subdomain, blocked_at, blocked_reason, blocked_by)
       VALUES
         ('site_normal', 'u1', 'org_1', 'acme', NULL, NULL, NULL),
         ('site_blocked', 'u2', 'org_1', 'spam', now(), 'phishing', 'admin-1'),
         ('site_unowned', NULL, NULL, 'orphan', NULL, NULL, NULL)`,
    );
    await query(
      `INSERT INTO site_pages (site_id, file_id, path, published_at)
       VALUES ('site_normal', 'doc1', 'index', '2026-12-01T00:00:00Z')`,
    );
    await query(
      `INSERT INTO site_domains (site_id, hostname, status, verification_token)
       VALUES ('site_normal', 'acme.example', 'active', 'super-secret-token'),
              ('site_normal', 'old.example', 'removed', 'old-secret')`,
    );

    const all = await listAdminSites();
    assert.equal(all.total, 3);
    assert.equal(all.marketingSiteUnowned, true);
    assert.equal(JSON.stringify(all).includes("super-secret-token"), false);
    assert.equal(JSON.stringify(all).includes("verification_token"), false);

    const normal = all.sites.find((s) => s.id === "site_normal")!;
    assert.equal(normal.subdomain, "acme");
    assert.equal(normal.owner?.email, "owner@example.test");
    assert.equal(normal.org?.memberCount, 2);
    assert.equal(normal.pageCount, 1);
    assert.equal(normal.lastPublishedAt, "2026-12-01T00:00:00.000Z");
    assert.deepEqual(normal.customDomains.map((d) => d.hostname), ["acme.example"]);
    assert.deepEqual(normal.anomalies, []);

    const blocked = all.sites.find((s) => s.id === "site_blocked")!;
    assert.equal(blocked.blocked?.reason, "phishing");
    assert.equal(blocked.blocked?.by, "admin-1");
    assert.deepEqual(blocked.anomalies, ["owner_never_signed_in"]);

    const unowned = all.sites.find((s) => s.id === "site_unowned")!;
    assert.equal(unowned.owner, null);
    assert.equal(unowned.org, null);
    assert.deepEqual(unowned.anomalies, ["no_owner", "no_org"]);

    const byDomain = await listAdminSites({ q: "acme.example" });
    assert.deepEqual(byDomain.sites.map((s) => s.id), ["site_normal"]);

    const literal = await listAdminSites({ q: "%" });
    assert.equal(literal.total, 0);

    await query("INSERT INTO sites (id, owner_sub, org_id) VALUES ('site_pagefirst', NULL, NULL)");
    assert.equal((await listAdminSites()).marketingSiteUnowned, true);
    await query("UPDATE sites SET owner_sub = 'u1', org_id = 'org_1' WHERE id = 'site_pagefirst'");
    const withMkt = await listAdminSites({ q: "site_pagefirst" });
    assert.equal(withMkt.marketingSiteUnowned, false);
    assert.equal(withMkt.sites[0]?.label, "pagefirst.io (marketing)");
  });

  test("migration 41 backfills blocked state from latest admin.site_block/unblock audit event", async () => {
    const client = new Client({ connectionString: url! });
    await client.connect();
    try {
      await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      for (const m of MIGRATIONS.filter((m) => m.id < 41)) await client.query(m.sql);
      await client.query("INSERT INTO users (sub, email) VALUES ('u1', 'u1@example.test')");
      await client.query("INSERT INTO organizations (id, name) VALUES ('org_1', 'Org 1')");
      await client.query("INSERT INTO sites (id, owner_sub, org_id) VALUES ('s_blocked', 'u1', 'org_1'), ('s_unblocked', 'u1', 'org_1')");
      await client.query(
        `INSERT INTO audit_events (event, outcome, site_id, page_path, actor_sub, at)
         VALUES
           ('admin.site_block', 'ok', 's_blocked', 'reason:spam link', 'admin-a', '2026-12-01T00:00:00Z'),
           ('admin.site_block', 'ok', 's_unblocked', 'reason:old', 'admin-a', '2026-12-01T00:00:00Z'),
           ('admin.site_unblock', 'ok', 's_unblocked', NULL, 'admin-b', '2026-12-02T00:00:00Z')`,
      );
      await client.query(MIGRATIONS.find((m) => m.id === 41)!.sql);
      const { rows } = await client.query("SELECT id, blocked_at, blocked_reason, blocked_by FROM sites ORDER BY id");
      assert.equal(rows.length, 2);
      assert.ok(rows[0].blocked_at);
      assert.equal(rows[0].blocked_reason, "spam link");
      assert.equal(rows[0].blocked_by, "admin-a");
      assert.equal(rows[1].blocked_at, null);
      assert.equal(rows[1].blocked_reason, null);
      assert.equal(rows[1].blocked_by, null);
    } finally {
      await client.end();
      await resetTestDatabase(url!);
      await migrate();
    }
  });
});
