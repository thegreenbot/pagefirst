import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { cacheMedia, mediaOwnerKey, readMedia, saveMedia } from "./media";

const url = testDatabaseUrl();
const png = new Uint8Array([1, 2, 3]);

describe("cached Doc images", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });
  after(closeDatabase);

  test("one account cannot overwrite another account's cached image", async () => {
    await cacheMedia("kix.shared", png, "image/png", "alice");
    await assert.rejects(() => cacheMedia("kix.shared", new Uint8Array([9, 9]), "image/png", "bob"), /another account/);
    assert.deepEqual((await readMedia("kix.shared"))?.bytes, png);
    await cacheMedia("kix.shared", new Uint8Array([4]), "image/png", "alice");
  });

  test("cached images count toward the owner's library", async () => {
    for (let i = 0; i < 24; i += 1) await cacheMedia(`kix.n${i}`, png, "image/png", "carol");
    await assert.rejects(() => cacheMedia("kix.extra", png, "image/png", "carol"), /full/);
    await cacheMedia("kix.n0", new Uint8Array([7]), "image/png", "carol");
  });

  test("media saved for an account is readable only with that account's key", async () => {
    const { id } = await saveMedia(png, "image/png", mediaOwnerKey("user-1"));
    assert.ok(await readMedia(id, mediaOwnerKey("user-1")));
    assert.equal(await readMedia(id, mediaOwnerKey("user-2")), null);
  });
});
