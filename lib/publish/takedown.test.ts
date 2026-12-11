import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { blockSite, TakedownError, unblockSite, type TakedownDeps } from "./takedown";

function deps() {
  const blocked = new Map<string, string>();
  const purged: string[] = [];
  const d: TakedownDeps = {
    resolve: async (target) => (target === "p1.sites.example" || target === "s1" ? { siteId: "s1", hostnames: ["p1.sites.example", "www.alice.com"] } : null),
    block: async (id, reason) => void blocked.set(id, reason),
    unblock: async (id) => void blocked.delete(id),
    purge: async (urls) => void purged.push(...urls),
  };
  return { d, blocked, purged };
}

describe("site takedown", () => {
  test("blocks by hostname or site id and purges every address", async () => {
    const { d, blocked, purged } = deps();
    const site = await blockSite("p1.sites.example", "  phishing  ", d);
    assert.equal(site.siteId, "s1");
    assert.equal(blocked.get("s1"), "phishing");
    assert.deepEqual(purged, ["https://p1.sites.example/", "https://www.alice.com/"]);
    await blockSite("s1", "again", d);
  });

  test("needs a reason and a real site", async () => {
    const { d, blocked } = deps();
    await assert.rejects(blockSite("s1", "  ", d), TakedownError);
    await assert.rejects(blockSite("nobody", "x", d), TakedownError);
    assert.equal(blocked.size, 0);
  });

  test("lifting the block restores the site", async () => {
    const { d, blocked } = deps();
    await blockSite("s1", "x", d);
    await unblockSite("p1.sites.example", d);
    assert.equal(blocked.size, 0);
    await assert.rejects(unblockSite("nobody", d), TakedownError);
  });
});
