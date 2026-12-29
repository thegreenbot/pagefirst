import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { ServiceError, type ServiceContext } from "./context";
import { requireManagedAsset } from "./asset-folder";
import { resetMemoryAssetFolders, assetFolderStore } from "@/lib/site/asset-folder-store";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { managedFolderAppProperties } from "@/lib/google/asset-folder";
import { googleSource } from "@/lib/testing/source";
import type { GoogleClient } from "@/lib/google/content-provider";

describe("requireManagedAsset", () => {
  beforeEach(() => {
    resetMemoryAssetFolders();
  });
  afterEach(() => {
    resetMemoryAssetFolders();
  });

  test("fails closed unless the managed folder id is on the credential allow-list", async () => {
    await assetFolderStore().putIfAbsent({
      siteId: "site_dev_mock",
      provider: GOOGLE_PROVIDER,
      folderId: "managedFolder001",
      name: "Pagefirst Assets",
      ownerSub: "owner-1",
      appProperties: managedFolderAppProperties("site_dev_mock"),
      createdAt: "2026-12-29T00:00:00.000Z",
    });
    const google: GoogleClient = {
      listDocuments: async () => [],
      fetchDocument: async () => ({}) as never,
      createDocument: async () => ({}) as never,
      batchUpdate: async () => undefined,
      parentsOf: async () => ["managedFolder001"],
    };
    const restricted: ServiceContext = {
      actor: { sub: "owner-1", client: "api" },
      source: googleSource("tok", google, ["site_root_folder_01"]),
      requestId: "r",
      siteId: "site_dev_mock",
    };
    await assert.rejects(
      () => requireManagedAsset(restricted, "sheetFileId001", "site_dev_mock"),
      (err: unknown) => err instanceof ServiceError && err.code === "forbidden",
    );

    const allowed: ServiceContext = {
      ...restricted,
      source: googleSource("tok", google, ["managedFolder001"]),
    };
    const record = await requireManagedAsset(allowed, "sheetFileId001", "site_dev_mock");
    assert.equal(record.folderId, "managedFolder001");
  });
});
