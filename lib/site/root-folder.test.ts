import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { MIGRATIONS } from "@/lib/db/migrations";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { checkPickedFolder, isFolderId, readRootFolder, writeRootFolder } from "./root-folder";
import { siteForOwner } from "./theme-config";

const url = testDatabaseUrl();

describe("picked folder validation", () => {
  test("accepts Drive folder ids and rejects short or odd values", () => {
    assert.equal(isFolderId("folderSiteRoot01"), true);
    assert.equal(isFolderId("short"), false);
    assert.equal(isFolderId("folder/../x"), false);
    assert.equal(isFolderId(12), false);
  });

  test("rejects a file, a trashed folder, and a missing grant", () => {
    assert.equal(checkPickedFolder({ id: "folderSiteRoot01", name: "Root", mimeType: "application/vnd.google-apps.folder", trashed: false }).ok, true);
    assert.equal(checkPickedFolder({ id: "notAFolder01", name: "Doc", mimeType: "application/vnd.google-apps.document", trashed: false }).ok, false);
    assert.equal(checkPickedFolder({ id: "trashedFolder1", name: "Trash", mimeType: "application/vnd.google-apps.folder", trashed: true }).ok, false);
    const missing = checkPickedFolder(null, 404);
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.needsPicker, true);
  });
});

describe("site root folder columns", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });
  after(async () => {
    await closeDatabase();
  });
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites CASCADE");
  });

  test("migration adds nullable folder columns and existing sites stay unbound", async () => {
    const migration = MIGRATIONS.find((entry) => entry.id === 42);
    assert.ok(migration);
    await query("INSERT INTO users (sub) VALUES ('owner-439')");
    const siteId = await siteForOwner("owner-439");
    const unbound = await readRootFolder(siteId);
    assert.equal(unbound.folderId, null);
    assert.equal(unbound.folderName, null);
    const bound = await writeRootFolder(siteId, "folderSiteRoot01", "Site root");
    assert.equal(bound.folderId, "folderSiteRoot01");
    const rows = await query<{ drive_root_folder_id: string; drive_root_folder_name: string }>(
      "SELECT drive_root_folder_id, drive_root_folder_name FROM sites WHERE id = $1",
      [siteId],
    );
    assert.equal(rows[0]?.drive_root_folder_id, "folderSiteRoot01");
    assert.equal(rows[0]?.drive_root_folder_name, "Site root");
  });
});
