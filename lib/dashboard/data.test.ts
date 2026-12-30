import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { dashboardRecentEdits, dashboardSites } from "./data";
import { defaultDashboardLayout } from "./layout";
import { readDashboardLayout, saveDashboardLayout } from "./preferences";

const url = testDatabaseUrl();

async function seedUser(sub: string, hd: string | null = null) {
  await query("INSERT INTO users (sub, email, hd) VALUES ($1, $2, $3)", [sub, `${sub}@example.test`, hd]);
  await query("INSERT INTO organizations (id, name) VALUES ($1, 'Personal')", [`org-${sub}`]);
  await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, $2, 'owner')", [`org-${sub}`, sub]);
  await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ($1, $2, $3, $4)", [`site-${sub}`, sub, `org-${sub}`, `site-${sub}`]);
}

async function seedEdit(sub: string, fileId: string, event = "page.commit", siteId: string | null = null) {
  await query(
    `INSERT INTO audit_events (actor_sub, event, file_id, outcome, page_path, site_id) VALUES ($1, $2, $3, 'ok', $4, $5)`,
    [sub, event, fileId, fileId, siteId],
  );
}

describe("dashboard data", { skip: !url }, () => {
  before(async () => {
    process.env.DATABASE_URL = url!;
    await resetTestDatabase(url!);
  });
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites, site_pages, site_domains CASCADE");
  });
  after(closeDatabase);

  test("sites list only the caller's organizations", async () => {
    await seedUser("alice");
    await seedUser("bob");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ('site-alice', 'fileAlice0001', 'index'), ('site-bob', 'fileBob000001', 'index')");
    const sites = await dashboardSites("alice");
    assert.deepEqual(sites.map((s) => s.id), ["site-alice"]);
    assert.equal(sites[0]!.pageCount, 1);
    assert.deepEqual(sites[0]!.pages.map((p) => p.fileId), ["fileAlice0001"]);
    assert.deepEqual(await dashboardSites("nobody"), []);
  });

  test("a member sees an organization site, but not when the org enforces another domain", async () => {
    await seedUser("owner", "corp.test");
    await seedUser("member", "other.test");
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ('org-owner', 'member', 'editor')");
    assert.ok((await dashboardSites("member")).some((s) => s.id === "site-owner"));
    await query("UPDATE organizations SET enforced_domain = 'corp.test' WHERE id = 'org-owner'");
    assert.ok(!(await dashboardSites("member")).some((s) => s.id === "site-owner"));
    assert.ok((await dashboardSites("owner")).some((s) => s.id === "site-owner"));
  });

  test("a site with an active custom domain uses its canonical domain as publishedUrl", async () => {
    await seedUser("owner");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ('site-owner', 'fileOwn000001', 'index')");
    await query(
      `INSERT INTO site_domains (site_id, hostname, status, verification_token, provider_ref, verified_at, created_at)
       VALUES
         ('site-owner', 'pagefirst.io', 'active', 't1', 'admin:direct', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
         ('site-owner', 'www.pagefirst.io', 'active', 't2', 'admin:direct', '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z')`,
    );

    const sites = await dashboardSites("owner");
    assert.equal(sites[0]!.id, "site-owner");
    assert.equal(sites[0]!.publishedUrl, "https://pagefirst.io/");
    assert.deepEqual(sites[0]!.pages.map((p) => p.fileId), ["fileOwn000001"]);
    assert.equal(sites[0]!.settingsPath, "/edit/fileOwn000001?siteId=site-owner&settings=site");
    assert.equal(sites[0]!.role, "owner");
  });

  test("recent edits are the caller's own, newest first, one row per page", async () => {
    await seedUser("alice");
    await seedUser("bob");
    await seedEdit("alice", "docAlice0001");
    await seedEdit("alice", "docAlice0002");
    await seedEdit("alice", "docAlice0001");
    await seedEdit("bob", "docBob0000001");
    const edits = await dashboardRecentEdits("alice");
    assert.deepEqual(edits.map((e) => e.fileId), ["docAlice0001", "docAlice0002"]);
    assert.ok(edits.every((e) => e.status === "Draft"));
    assert.deepEqual(await dashboardRecentEdits("nobody"), []);
  });

  test("edits recorded against a site the caller cannot see are hidden", async () => {
    await seedUser("carol");
    await seedUser("dave");
    await seedEdit("carol", "docHidden0001", "page.commit", "site-dave");
    await seedEdit("carol", "docOwn0000001", "page.commit", "site-carol");
    assert.deepEqual((await dashboardRecentEdits("carol")).map((e) => e.fileId), ["docOwn0000001"]);
  });

  test("layout preferences default, persist per user, and survive an unknown stored value", async () => {
    await seedUser("alice");
    await seedUser("bob");
    assert.deepEqual(await readDashboardLayout("alice"), defaultDashboardLayout());
    const custom = { version: 1 as const, widgets: [{ id: "recent-edits" as const, visible: false }, { id: "sites" as const, visible: true }] };
    assert.equal(await saveDashboardLayout("alice", custom), true);
    assert.deepEqual(await readDashboardLayout("alice"), custom);
    assert.deepEqual(await readDashboardLayout("bob"), defaultDashboardLayout());
    await query("UPDATE users SET dashboard_layout = '{\"version\":9}'::jsonb WHERE sub = 'alice'");
    assert.deepEqual(await readDashboardLayout("alice"), defaultDashboardLayout());
    assert.equal(await saveDashboardLayout("ghost", custom), false);
  });
});
