import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { canEditSite, resolveEditorSite } from "./editor-site";
import { canAccessSite } from "@/lib/tenant/orgs";
import { siteForOwner } from "./theme-config";

const url = testDatabaseUrl();

async function createSecondSite(ownerSub: string, siteId: string): Promise<string> {
  const orgId = `org_${siteId}`;
  await query("INSERT INTO organizations (id, name) VALUES ($1, 'Studio')", [orgId]);
  await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, $2, 'owner')", [orgId, ownerSub]);
  await query("INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ($1, $2, $3, $4)", [siteId, ownerSub, orgId, siteId.replace(/_/g, "-")]);
  return siteId;
}

describe("editor site resolution (#440)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.DATABASE_URL = url!;
    await resetTestDatabase(url!);
  });
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites, site_pages CASCADE");
  });
  after(closeDatabase);

  test("an explicit Personal siteId wins over another site owned by the same user", async () => {
    const personal = await siteForOwner("owner-440");
    const studio = await createSecondSite("owner-440", "site_studio440");
    const resolved = await resolveEditorSite("owner-440", "docPersonal1", personal);
    assert.equal(resolved?.siteId, personal);
    assert.notEqual(resolved?.siteId, studio);
  });

  test("legacy links resolve to the site that owns the page row", async () => {
    const personal = await siteForOwner("owner-440b");
    const studio = await createSecondSite("owner-440b", "site_studio440b");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'docPersonal1', 'about')", [personal]);
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'docStudio1', 'about')", [studio]);
    assert.equal((await resolveEditorSite("owner-440b", "docPersonal1", null))?.siteId, personal);
    assert.equal((await resolveEditorSite("owner-440b", "docStudio1", null))?.siteId, studio);
  });

  test("an unauthorized siteId is refused", async () => {
    await siteForOwner("owner-440c");
    assert.equal(await resolveEditorSite("owner-440c", "docX", "site_not_theirs_01"), null);
    assert.equal(await resolveEditorSite("stranger-440", "docX", "site_studio440"), null);
  });

  test("a viewer can open a site but cannot edit it", async () => {
    const personal = await siteForOwner("owner-440d");
    await query("INSERT INTO users (sub, email) VALUES ('viewer-440d', 'viewer-440d@example.test')");
    const [{ org_id }] = await query<{ org_id: string }>("SELECT org_id FROM sites WHERE id = $1", [personal]);
    await query("INSERT INTO org_members (org_id, sub, role) VALUES ($1, 'viewer-440d', 'viewer')", [org_id]);
    assert.equal(await canAccessSite("viewer-440d", personal, "viewer"), true);
    assert.equal(await canEditSite("viewer-440d", personal), false);
    const resolved = await resolveEditorSite("viewer-440d", "docX", personal);
    assert.equal(resolved?.siteId, personal);
  });
});
