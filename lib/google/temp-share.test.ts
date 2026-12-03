import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { clearPendingShare, listPendingShares, recordPendingShare, resetPendingSharesForTests } from "./pending-shares";
import {
  SHARE_MAX_AGE_MS,
  sweepPendingShares,
  tempShareUri,
  withTempPublicShare,
  type DriveShareClient,
} from "./temp-share";

type Perm = { id: string; type: string; role: string };

function fakeDrive(): DriveShareClient & { perms: Map<string, Perm[]>; createCount: number; deleteCount: number } {
  const perms = new Map<string, Perm[]>();
  let next = 1;
  return {
    perms,
    createCount: 0,
    deleteCount: 0,
    async createAnyoneReader(_token, fileId) {
      this.createCount += 1;
      const id = `p${next++}`;
      const list = perms.get(fileId) ?? [];
      list.push({ id, type: "anyone", role: "reader" });
      perms.set(fileId, list);
      return { permissionId: id };
    },
    async deletePermission(_token, fileId, permissionId) {
      this.deleteCount += 1;
      const list = perms.get(fileId) ?? [];
      perms.set(
        fileId,
        list.filter((p) => p.id !== permissionId),
      );
    },
    async listPermissions(_token, fileId) {
      return [...(perms.get(fileId) ?? [])];
    },
  };
}

function publicAnyone(client: DriveShareClient & { perms: Map<string, Perm[]> }, fileId: string): Perm[] {
  return (client.perms.get(fileId) ?? []).filter((p) => p.type === "anyone");
}

describe("temp Drive share (#20)", () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    resetPendingSharesForTests();
  });

  test("tempShareUri is a Drive view link for the file", () => {
    assert.equal(tempShareUri("abc-123"), "https://drive.google.com/uc?export=view&id=abc-123");
  });

  test("withTempPublicShare creates, runs work, then removes the permission in finally", async () => {
    const drive = fakeDrive();
    const seen: string[] = [];
    const result = await withTempPublicShare(
      { token: "t", fileId: "file-1", actorSub: "user-1", client: drive },
      async (uri) => {
        seen.push(uri);
        assert.equal(publicAnyone(drive, "file-1").length, 1);
        assert.equal((await listPendingShares()).length, 1);
        return "ok";
      },
    );
    assert.equal(result, "ok");
    assert.deepEqual(seen, [tempShareUri("file-1")]);
    assert.equal(publicAnyone(drive, "file-1").length, 0);
    assert.equal((await listPendingShares()).length, 0);
    assert.equal(drive.createCount, 1);
    assert.equal(drive.deleteCount, 1);
  });

  test("withTempPublicShare still unshares when work throws", async () => {
    const drive = fakeDrive();
    await assert.rejects(
      withTempPublicShare({ token: "t", fileId: "file-2", actorSub: "user-1", client: drive }, async () => {
        throw new Error("insert failed");
      }),
      /insert failed/,
    );
    assert.equal(publicAnyone(drive, "file-2").length, 0);
    assert.equal((await listPendingShares()).length, 0);
  });

  test("a kill mid-insert leaves a public share until the sweeper runs, then none", async () => {
    const drive = fakeDrive();
    // Simulate create + persist, then process death before finally.
    const { permissionId } = await drive.createAnyoneReader("t", "file-kill");
    await recordPendingShare({
      fileId: "file-kill",
      permissionId,
      actorSub: "user-1",
      createdAt: Date.now() - SHARE_MAX_AGE_MS - 1,
    });
    assert.equal(publicAnyone(drive, "file-kill").length, 1);
    assert.equal((await listPendingShares()).length, 1);

    const swept = await sweepPendingShares({
      client: drive,
      tokenFor: async () => "t",
      maxAgeMs: SHARE_MAX_AGE_MS,
    });
    assert.deepEqual(swept, { removed: 1, failed: 0 });
    assert.equal(publicAnyone(drive, "file-kill").length, 0, "sweeper must leave no public permission");
    assert.equal((await listPendingShares()).length, 0);
  });

  test("the sweeper skips young shares and retries when the token is missing", async () => {
    const drive = fakeDrive();
    const young = await drive.createAnyoneReader("t", "young");
    await recordPendingShare({ fileId: "young", permissionId: young.permissionId, actorSub: "u", createdAt: Date.now() });
    const orphan = await drive.createAnyoneReader("t", "orphan");
    await recordPendingShare({
      fileId: "orphan",
      permissionId: orphan.permissionId,
      actorSub: "gone",
      createdAt: Date.now() - SHARE_MAX_AGE_MS - 1,
    });

    const swept = await sweepPendingShares({
      client: drive,
      tokenFor: async (sub) => (sub === "gone" ? null : "t"),
      maxAgeMs: SHARE_MAX_AGE_MS,
    });
    assert.deepEqual(swept, { removed: 0, failed: 1 });
    assert.equal(publicAnyone(drive, "young").length, 1);
    assert.equal(publicAnyone(drive, "orphan").length, 1);
    assert.equal((await listPendingShares(SHARE_MAX_AGE_MS)).length, 1);
  });

  test("clearPendingShare is idempotent", async () => {
    await recordPendingShare({ fileId: "f", permissionId: "p", actorSub: "u" });
    await clearPendingShare("f", "p");
    await clearPendingShare("f", "p");
    assert.equal((await listPendingShares()).length, 0);
  });
});

const dbUrl = testDatabaseUrl();

describe("pending Drive shares in Postgres", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await resetTestDatabase(dbUrl!);
  });
  beforeEach(async () => {
    resetPendingSharesForTests();
    await query("DELETE FROM pending_drive_shares");
  });
  after(async () => {
    await closeDatabase();
  });

  test("pending shares survive a process-local clear and the sweeper removes them", async () => {
    const drive = fakeDrive();
    const { permissionId } = await drive.createAnyoneReader("t", "pg-file");
    await recordPendingShare({
      fileId: "pg-file",
      permissionId,
      actorSub: "user-pg",
      createdAt: Date.now() - SHARE_MAX_AGE_MS - 5_000,
    });
    // Memory was never used; Postgres holds the row.
    resetPendingSharesForTests();
    assert.equal((await listPendingShares()).length, 1);

    const swept = await sweepPendingShares({
      client: drive,
      tokenFor: async () => "t",
      maxAgeMs: SHARE_MAX_AGE_MS,
    });
    assert.deepEqual(swept, { removed: 1, failed: 0 });
    assert.equal(publicAnyone(drive, "pg-file").length, 0);
    assert.equal((await listPendingShares()).length, 0);
  });
});
