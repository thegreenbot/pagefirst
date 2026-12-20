import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { closeDatabase, migrate, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { bindMarketingSite } from "@/lib/marketing/owner";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import {
  addSiteMember,
  AdminSiteError,
  assignSiteOwner,
  getAdminSiteDetail,
  removeSiteMember,
  unbindSiteOwner,
} from "./site-access";

const url = testDatabaseUrl();

describe("admin site access", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await resetTestDatabase(url!);
    await migrate();
  });
  beforeEach(async () => {
    await query("TRUNCATE site_domains, site_pages, sites, org_members, organizations, users CASCADE");
    await query(
      "INSERT INTO users (sub, email) VALUES ('owner1', 'owner1@example.test'), ('owner2', 'owner2@example.test'), ('editor1', 'editor1@example.test')",
    );
    await query("INSERT INTO organizations (id, name, plan) VALUES ('org_one', 'Org One', 'pro')");
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ('org_one', 'owner1', 'owner')");
    await query(
      "INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site_target', 'owner1', 'org_one', 'target'), ('site_sibling', 'owner1', 'org_one', 'sibling')",
    );
  });
  after(closeDatabase);

  test("reassigns owner for only the target site and leaves sibling untouched", async () => {
    const result = await assignSiteOwner({ siteId: "site_target", ownerSub: "owner2" });
    assert.equal(result.created, false);
    assert.deepEqual(result.before, { ownerSub: "owner1", orgId: "org_one" });
    assert.equal(result.after.ownerSub, "owner2");
    assert.notEqual(result.after.orgId, "org_one");

    const sibling = await getAdminSiteDetail("site_sibling");
    assert.equal(sibling?.owner?.sub, "owner1");
    assert.equal(sibling?.org?.id, "org_one");

    const target = await getAdminSiteDetail("site_target");
    assert.equal(target?.owner?.sub, "owner2");
    assert.equal(target?.org?.id, result.after.orgId);
  });

  test("refuses empty or invalid ownerSub and missing site/org", async () => {
    await assert.rejects(
      () => assignSiteOwner({ siteId: "site_target", ownerSub: "   " }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 400,
    );
    await assert.rejects(
      () => assignSiteOwner({ siteId: "missing", ownerSub: "owner2" }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 404,
    );
    await assert.rejects(
      () => assignSiteOwner({ siteId: "site_target", ownerSub: "owner2", orgId: "org_missing" }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 404,
    );
  });

  test("unbinds a site and blocks member management until rebound", async () => {
    const unbound = await unbindSiteOwner("site_target");
    assert.deepEqual(unbound.before, { ownerSub: "owner1", orgId: "org_one" });
    assert.deepEqual(unbound.after, { ownerSub: null, orgId: null });

    const detail = await getAdminSiteDetail("site_target");
    assert.equal(detail?.owner, null);
    assert.equal(detail?.org, null);
    assert.deepEqual(detail?.members, []);
    assert.deepEqual(detail?.anomalies, ["no_owner", "no_org"]);

    await assert.rejects(
      () => addSiteMember({ siteId: "site_target", sub: "editor1", role: "editor" }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 400,
    );
  });

  test("adds, updates, and removes members including on personal orgs, refusing to remove the site owner", async () => {
    await assignSiteOwner({ siteId: "site_target", ownerSub: "owner2" });

    const added = await addSiteMember({ siteId: "site_target", sub: "editor1", role: "editor" });
    assert.equal(added.beforeRole, null);
    assert.equal(added.afterRole, "editor");

    const changed = await addSiteMember({ siteId: "site_target", sub: "editor1", role: "admin" });
    assert.equal(changed.beforeRole, "editor");
    assert.equal(changed.afterRole, "admin");

    await assert.rejects(
      () => removeSiteMember({ siteId: "site_target", sub: "owner2" }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 409,
    );

    const removed = await removeSiteMember({ siteId: "site_target", sub: "editor1" });
    assert.equal(removed.beforeRole, "admin");
    assert.equal(removed.afterRole, null);

    await assert.rejects(
      () => removeSiteMember({ siteId: "site_target", sub: "editor1" }),
      (error: unknown) => error instanceof AdminSiteError && error.status === 404,
    );
  });

  test("bindMarketingSite works both when row is absent and when row exists unbound", async () => {
    const created = await bindMarketingSite("owner1");
    assert.deepEqual(created, {
      siteId: MARKETING_SITE_ID,
      ownerSub: "owner1",
      created: true,
      previousOwnerSub: null,
    });

    await unbindSiteOwner(MARKETING_SITE_ID);
    const rebound = await bindMarketingSite("owner2");
    assert.deepEqual(rebound, {
      siteId: MARKETING_SITE_ID,
      ownerSub: "owner2",
      created: false,
      previousOwnerSub: null,
    });

    const detail = await getAdminSiteDetail(MARKETING_SITE_ID);
    assert.equal(detail?.owner?.sub, "owner2");
  });
});
