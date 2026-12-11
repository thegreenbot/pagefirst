import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { decide, requestsByHost, type SiteUsage } from "./ceiling";

const u = (siteId: string, plan: SiteUsage["plan"], requests: number): SiteUsage => ({ siteId, plan, requests });
const none = new Set<string>();

describe("request ceiling decisions", () => {
  test("a free site over 300K a day is throttled; one under is left alone", () => {
    const d = decide([u("a", "free", 300_001), u("b", "free", 299_999)], none);
    assert.deepEqual(d.throttle.map((t) => t.siteId), ["a"]);
    assert.deepEqual(d.release, []);
  });

  test("paid sites alert at the ceiling and throttle only at 5x", () => {
    const d = decide([u("p", "pro", 2_000_000), u("q", "pro", 7_600_000), u("t", "team", 3_000_001)], none);
    assert.deepEqual(d.alert.map((a) => a.siteId).sort(), ["p", "t"]);
    assert.deepEqual(d.throttle.map((t) => t.siteId), ["q"]);
  });

  test("enterprise has no ceiling", () => {
    const d = decide([u("e", "enterprise", 900_000_000)], none);
    assert.deepEqual(d, { throttle: [], release: [], alert: [] });
  });

  test("the shared free budget throttles the busiest sites until the rest fit", () => {
    const usage = ["a", "b", "c", "d", "e"].map((id, i) => u(id, "free", 250_000 - i * 10_000));
    const d = decide(usage, none);
    // total 1,100,000 over the 1,000,000 budget: the busiest goes, the remaining 850,000 fit.
    assert.deepEqual(d.throttle.map((t) => t.siteId), ["a"]);
  });

  test("a throttled site stays throttled until it falls below 80% of its ceiling, then is released", () => {
    const held = decide([u("a", "free", 270_000)], new Set(["a"]));
    assert.deepEqual(held.release, []);
    const freed = decide([u("a", "free", 239_999)], new Set(["a"]));
    assert.deepEqual(freed.release, ["a"]);
    assert.deepEqual(decide([], new Set(["gone"])).release, ["gone"], "no traffic in 24h");
  });

  test("already-throttled sites that are still over are not written again", () => {
    const d = decide([u("a", "free", 400_000)], new Set(["a"]));
    assert.deepEqual(d, { throttle: [], release: [], alert: [] });
  });
});

describe("analytics read", () => {
  test("sums groups per lowercase host", async () => {
    process.env.CLOUDFLARE_ZONE_ID = "z";
    process.env.CLOUDFLARE_ANALYTICS_TOKEN = "t";
    let sent = "";
    const fake = (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [
        { count: 5, dimensions: { clientRequestHTTPHost: "P1.sites.example" } },
        { count: 7, dimensions: { clientRequestHTTPHost: "p1.sites.example" } },
      ] }] } } });
    }) as unknown as typeof fetch;
    const map = await requestsByHost(new Date("2026-12-10T12:00:00Z"), fake);
    assert.equal(map.get("p1.sites.example"), 12);
    assert.match(sent, /"since":"2026-12-09T12:00:00.000Z"/);
    delete process.env.CLOUDFLARE_ZONE_ID;
    delete process.env.CLOUDFLARE_ANALYTICS_TOKEN;
  });
});
