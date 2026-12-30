import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { MIGRATIONS } from "@/lib/db/migrations";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { managedFolderAppProperties } from "@/lib/google/asset-folder";
import { siteForOwner } from "./theme-config";
import { assetFolderStore } from "./asset-folder-store";

const url = testDatabaseUrl();

describe("site asset folder store", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });
  after(async () => {
    await closeDatabase();
  });
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites CASCADE");
  });

  test("migration 43 stores a validated folder id and putIfAbsent keeps the winner", async () => {
    const migration = MIGRATIONS.find((entry) => entry.id === 43);
    assert.ok(migration);
    await query("INSERT INTO users (sub) VALUES ('owner-319')");
    const siteId = await siteForOwner("owner-319");
    const store = assetFolderStore();
    const first = await store.putIfAbsent({
      siteId,
      provider: GOOGLE_PROVIDER,
      folderId: "managedFolder001",
      name: "Pagefirst Assets",
      ownerSub: "owner-319",
      appProperties: managedFolderAppProperties(siteId),
      createdAt: "2026-12-29T00:00:00.000Z",
    });
    const second = await store.putIfAbsent({
      siteId,
      provider: GOOGLE_PROVIDER,
      folderId: "managedFolder002",
      name: "Other",
      ownerSub: "owner-b",
      appProperties: managedFolderAppProperties(siteId),
      createdAt: "2026-12-29T00:00:01.000Z",
    });
    assert.equal(first.folderId, "managedFolder001");
    assert.equal(second.folderId, "managedFolder001");
    assert.equal(second.ownerSub, "owner-319");
    await assert.rejects(() =>
      store.putIfAbsent({
        siteId: `${siteId}x`,
        provider: GOOGLE_PROVIDER,
        folderId: "bad",
        name: "Bad",
        ownerSub: "owner-319",
        appProperties: {},
        createdAt: "2026-12-29T00:00:00.000Z",
      }),
    );
  });
});
