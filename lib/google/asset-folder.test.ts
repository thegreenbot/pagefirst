import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { ServiceError } from "@/lib/service/context";
import {
  MANAGED_FOLDER_APP_PROPERTY,
  MANAGED_FOLDER_APP_PROPERTY_VALUE,
  SITE_ID_APP_PROPERTY,
  assertManagedFolderAllowed,
  createInMemoryAssetFolderStore,
  createMockDriveFolderClient,
  ensureManagedAssetFolder,
  isValidManagedFolderId,
  managedFolderAppProperties,
  managedFolderName,
  type AssetFolderRecord,
  type AssetFolderStore,
  type DriveFolderClient,
} from "./asset-folder";

function httpError(status: number, message = `Drive failed (${status})`): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("managed Google Drive asset folder helpers", () => {
  it("builds stable appProperties and folder names", () => {
    assert.deepEqual(managedFolderAppProperties("site-123"), {
      [MANAGED_FOLDER_APP_PROPERTY]: MANAGED_FOLDER_APP_PROPERTY_VALUE,
      [SITE_ID_APP_PROPERTY]: "site-123",
    });
    assert.equal(managedFolderName("site-123"), "Pagefirst Assets (site-123)");
  });

  it("validates Google Drive folder ids", () => {
    assert.equal(isValidManagedFolderId("valid_folder-id_1234"), true);
    assert.equal(isValidManagedFolderId("short"), false);
    assert.equal(isValidManagedFolderId("bad/id/with/slashes"), false);
    assert.equal(isValidManagedFolderId(null), false);
    assert.equal(isValidManagedFolderId(undefined), false);
    assert.equal(isValidManagedFolderId(123456789012), false);
  });
});

const ROOT = "site_root_folder_01";

function input(siteId: string, actorSub: string, extra: { driveRootFolderId?: string | null } = {}) {
  return { siteId, actorSub, accessToken: "tok", driveRootFolderId: extra.driveRootFolderId === undefined ? ROOT : extra.driveRootFolderId };
}

describe("ensureManagedAssetFolder", () => {
  it("rejects empty siteId or actorSub", async () => {
    const deps = {
      drive: createMockDriveFolderClient(),
      store: createInMemoryAssetFolderStore(),
    };
    await assert.rejects(
      () => ensureManagedAssetFolder(deps, { siteId: "   ", actorSub: "owner-1", accessToken: "t", driveRootFolderId: ROOT }),
      (err: unknown) => err instanceof ServiceError && err.code === "invalid",
    );
    await assert.rejects(
      () => ensureManagedAssetFolder(deps, { siteId: "site-1", actorSub: "", accessToken: "t", driveRootFolderId: ROOT }),
      (err: unknown) => err instanceof ServiceError && err.code === "invalid",
    );
  });

  it("fails closed without writing when the site Drive root is unbound", async () => {
    const store = createInMemoryAssetFolderStore();
    const result = await ensureManagedAssetFolder(
      { drive: createMockDriveFolderClient(), store },
      input("site-unbound", "owner-1", { driveRootFolderId: null }),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "root_folder_unbound");
    assert.equal(await store.get("site-unbound"), null);
  });

  it("creates a managed folder on demand and reuses it from the store", async () => {
    const drive = createMockDriveFolderClient();
    const store = createInMemoryAssetFolderStore();

    const first = await ensureManagedAssetFolder(
      { drive, store },
      input("site-alpha", "owner-1"),
    );
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.created, true);
    assert.equal(first.reusedFromDrive, false);
    assert.equal(first.record.provider, GOOGLE_PROVIDER);
    assert.equal(first.record.ownerSub, "owner-1");
    assert.equal(first.record.name, "Pagefirst Assets (site-alpha)");
    assert.deepEqual(first.record.appProperties, managedFolderAppProperties("site-alpha"));

    const second = await ensureManagedAssetFolder(
      { drive, store },
      input("site-alpha", "owner-1"),
    );
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.created, false);
    assert.equal(second.reusedFromDrive, false);
    assert.equal(second.record.folderId, first.record.folderId);

    await store.delete("site-alpha");
    assert.equal(await store.get("site-alpha"), null);
  });

  it("reuses an existing non-trashed folder found in Drive via appProperties when store is empty", async () => {
    const existingId = "existing_drive_folder_001";
    const drive = createMockDriveFolderClient([
      {
        id: "trashed_folder_001",
        name: "Old Assets",
        appProperties: managedFolderAppProperties("site-beta"),
        trashed: true,
        parentId: ROOT,
      },
      {
        id: existingId,
        name: "Existing Assets",
        appProperties: managedFolderAppProperties("site-beta"),
        trashed: false,
        parentId: ROOT,
      },
    ]);
    const store = createInMemoryAssetFolderStore();

    const result = await ensureManagedAssetFolder(
      { drive, store },
      input("site-beta", "owner-2"),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.created, false);
    assert.equal(result.reusedFromDrive, true);
    assert.equal(result.record.folderId, existingId);
    assert.equal(result.record.name, "Existing Assets");
    assert.equal((await store.get("site-beta"))?.folderId, existingId);
  });

  it("preserves the concurrent putIfAbsent winner", async () => {
    const winner: AssetFolderRecord = {
      siteId: "site-race",
      provider: GOOGLE_PROVIDER,
      folderId: "winner_folder_id_0001",
      name: "Pagefirst Assets (site-race)",
      ownerSub: "owner-a",
      appProperties: managedFolderAppProperties("site-race"),
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const backing = createInMemoryAssetFolderStore();
    const racingStore: AssetFolderStore = {
      async get() {
        return null;
      },
      async putIfAbsent(candidate) {
        await backing.putIfAbsent(winner);
        return backing.putIfAbsent(candidate);
      },
      delete: (id) => backing.delete(id),
    };
    const drive = createMockDriveFolderClient();

    const result = await ensureManagedAssetFolder(
      { drive, store: racingStore },
      input("site-race", "owner-b"),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.created, false);
    assert.equal(result.record.folderId, winner.folderId);
    assert.equal(result.record.ownerSub, winner.ownerSub);
  });

  it("detects a trashed stored folder", async () => {
    const folderId = "trashed_stored_folder_01";
    const drive = createMockDriveFolderClient([
      {
        id: folderId,
        name: "Pagefirst Assets (site-trash)",
        appProperties: managedFolderAppProperties("site-trash"),
        trashed: true,
        parentId: ROOT,
      },
    ]);
    const store = createInMemoryAssetFolderStore();
    await store.putIfAbsent({
      siteId: "site-trash",
      provider: GOOGLE_PROVIDER,
      folderId,
      name: "Pagefirst Assets (site-trash)",
      ownerSub: "owner-1",
      appProperties: managedFolderAppProperties("site-trash"),
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const result = await ensureManagedAssetFolder(
      { drive, store },
      input("site-trash", "owner-1"),
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "folder_trashed");
  });

  it("rejects invalid folder ids from store, Drive search, and Drive create", async () => {
    const storeWithBadId = createInMemoryAssetFolderStore();
    await storeWithBadId.putIfAbsent({
      siteId: "site-bad",
      provider: GOOGLE_PROVIDER,
      folderId: "bad/id",
      name: "Bad",
      ownerSub: "owner-1",
      appProperties: managedFolderAppProperties("site-bad"),
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const res1 = await ensureManagedAssetFolder(
      { drive: createMockDriveFolderClient(), store: storeWithBadId },
      input("site-bad", "owner-1"),
    );
    assert.equal(res1.ok, false);
    if (!res1.ok) assert.equal(res1.code, "invalid_folder_id");

    const storeSearchBad = createInMemoryAssetFolderStore();
    const driveBadSearch = createMockDriveFolderClient([
      { id: "bad", name: "Bad", appProperties: managedFolderAppProperties("site-bad-2"), parentId: ROOT },
    ]);
    const res2 = await ensureManagedAssetFolder(
      { drive: driveBadSearch, store: storeSearchBad },
      input("site-bad-2", "owner-1"),
    );
    assert.equal(res2.ok, false);
    if (!res2.ok) assert.equal(res2.code, "invalid_folder_id");
    assert.equal(await storeSearchBad.get("site-bad-2"), null);

    const storeCreateBad = createInMemoryAssetFolderStore();
    const driveBadCreate: DriveFolderClient = {
      findByAppProperty: async () => [],
      createFolder: async () => ({
        id: "x",
        name: "Bad",
        appProperties: managedFolderAppProperties("site-bad-3"),
      }),
      getFolder: async () => null,
    };
    const res3 = await ensureManagedAssetFolder(
      { drive: driveBadCreate, store: storeCreateBad },
      input("site-bad-3", "owner-1"),
    );
    assert.equal(res3.ok, false);
    if (!res3.ok) assert.equal(res3.code, "invalid_folder_id");
    assert.equal(await storeCreateBad.get("site-bad-3"), null);
  });

  it("returns picker_handoff_required for non-owners on 403, 404, or null, and forbidden/not_found for owners", async () => {
    const folderId = "shared_site_folder_0001";
    const store = createInMemoryAssetFolderStore();
    await store.putIfAbsent({
      siteId: "site-team",
      provider: GOOGLE_PROVIDER,
      folderId,
      name: "Pagefirst Assets (site-team)",
      ownerSub: "owner-1",
      appProperties: managedFolderAppProperties("site-team"),
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const cases: { name: string; getFolder: DriveFolderClient["getFolder"]; ownerCode: string }[] = [
      { name: "403 status", getFolder: async () => { throw httpError(403); }, ownerCode: "forbidden" },
      { name: "404 message", getFolder: async () => { throw new Error("Drive get failed (404)"); }, ownerCode: "not_found" },
      { name: "null response", getFolder: async () => null, ownerCode: "not_found" },
    ];

    for (const c of cases) {
      const drive: DriveFolderClient = {
        findByAppProperty: async () => [],
        createFolder: async () => { throw new Error("should not create"); },
        getFolder: c.getFolder,
      };
      const memberRes = await ensureManagedAssetFolder(
        { drive, store },
        input("site-team", "member-2"),
      );
      assert.equal(memberRes.ok, false, c.name);
      if (!memberRes.ok) {
        assert.equal(memberRes.code, "picker_handoff_required", c.name);
        if (memberRes.code === "picker_handoff_required") {
          assert.equal(memberRes.folderId, folderId);
          assert.equal(memberRes.ownerSub, "owner-1");
        }
      }

      const ownerRes = await ensureManagedAssetFolder(
        { drive, store },
        input("site-team", "owner-1"),
      );
      assert.equal(ownerRes.ok, false, c.name);
      if (!ownerRes.ok) assert.equal(ownerRes.code, c.ownerCode, c.name);
    }

    const drive500: DriveFolderClient = {
      findByAppProperty: async () => [],
      createFolder: async () => { throw new Error("should not create"); },
      getFolder: async () => { throw httpError(500, "boom"); },
    };
    const res500 = await ensureManagedAssetFolder(
      { drive: drive500, store },
      input("site-team", "owner-1"),
    );
    assert.equal(res500.ok, false);
    if (!res500.ok) assert.equal(res500.code, "upstream_error");
  });

  it("leaves no partial state in the store when Drive lookup or create fails", async () => {
    const store = createInMemoryAssetFolderStore();

    const failSearch403: DriveFolderClient = {
      findByAppProperty: async () => { throw httpError(403, "denied"); },
      createFolder: async () => { throw new Error("should not run"); },
      getFolder: async () => null,
    };
    const r1 = await ensureManagedAssetFolder(
      { drive: failSearch403, store },
      input("site-err-1", "owner-1"),
    );
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.equal(r1.code, "forbidden");
    assert.equal(await store.get("site-err-1"), null);

    const failSearch502: DriveFolderClient = {
      findByAppProperty: async () => { throw new Error("network down"); },
      createFolder: async () => { throw new Error("should not run"); },
      getFolder: async () => null,
    };
    const r2 = await ensureManagedAssetFolder(
      { drive: failSearch502, store },
      input("site-err-2", "owner-1"),
    );
    assert.equal(r2.ok, false);
    if (!r2.ok) assert.equal(r2.code, "upstream_error");
    assert.equal(await store.get("site-err-2"), null);

    const failCreate403: DriveFolderClient = {
      findByAppProperty: async () => [],
      createFolder: async () => { throw httpError(403); },
      getFolder: async () => null,
    };
    const r3 = await ensureManagedAssetFolder(
      { drive: failCreate403, store },
      input("site-err-3", "owner-1"),
    );
    assert.equal(r3.ok, false);
    if (!r3.ok) assert.equal(r3.code, "forbidden");
    assert.equal(await store.get("site-err-3"), null);

    const failCreate500: DriveFolderClient = {
      findByAppProperty: async () => [],
      createFolder: async () => { throw { statusCode: 500 }; },
      getFolder: async () => null,
    };
    const r4 = await ensureManagedAssetFolder(
      { drive: failCreate500, store },
      input("site-err-4", "owner-1"),
    );
    assert.equal(r4.ok, false);
    if (!r4.ok) assert.equal(r4.code, "upstream_error");
    assert.equal(await store.get("site-err-4"), null);
  });

  it("creates the folder under the site Drive root and ignores a match outside that root", async () => {
    const drive = createMockDriveFolderClient([
      {
        id: "outside_root_folder_01",
        name: "Loose Assets",
        appProperties: managedFolderAppProperties("site-parent"),
        parentId: "other_root_folder_01",
      },
    ]);
    const store = createInMemoryAssetFolderStore();
    const result = await ensureManagedAssetFolder({ drive, store }, input("site-parent", "owner-1"));
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.created, true);
    assert.notEqual(result.record.folderId, "outside_root_folder_01");
    const meta = await drive.getFolder("tok", result.record.folderId);
    assert.deepEqual(meta?.parents, [ROOT]);
  });
});

describe("assertManagedFolderAllowed", () => {
  const validId = "allowed_folder_id_0001";

  it("allows undefined folderIds (full browser session)", () => {
    assert.doesNotThrow(() => assertManagedFolderAllowed(undefined, validId));
  });

  it("allows explicit inclusion in folderIds", () => {
    assert.doesNotThrow(() => assertManagedFolderAllowed(["other_folder_id_0002", validId], validId));
  });

  it("fails closed when omitted or invalid", () => {
    assert.throws(
      () => assertManagedFolderAllowed(["other_folder_id_0002"], validId),
      (err: unknown) => err instanceof ServiceError && err.code === "forbidden",
    );
    assert.throws(
      () => assertManagedFolderAllowed([], validId),
      (err: unknown) => err instanceof ServiceError && err.code === "forbidden",
    );
    assert.throws(
      () => assertManagedFolderAllowed(["bad"], "bad"),
      (err: unknown) => err instanceof ServiceError && err.code === "forbidden",
    );
  });
});
