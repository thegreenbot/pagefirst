import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { pageUrl, purgeUrls } from "./purge";

describe("edge cache purge", () => {
  const realFetch = globalThis.fetch;
  let calls: { url: string; body: { files: string[] }; auth: string | null }[];
  beforeEach(() => {
    calls = [];
    process.env.CLOUDFLARE_ZONE_ID = "zone1";
    process.env.CLOUDFLARE_PURGE_TOKEN = "tok";
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.CLOUDFLARE_ZONE_ID;
    delete process.env.CLOUDFLARE_PURGE_TOKEN;
  });

  test("maps page paths to the URLs visitors request", () => {
    assert.equal(pageUrl("p1.sites.example", "index"), "https://p1.sites.example/");
    assert.equal(pageUrl("p1.sites.example", "/blog/post"), "https://p1.sites.example/blog/post");
  });

  test("purges in batches of 30 with the purge token", async () => {
    const urls = Array.from({ length: 65 }, (_, i) => `https://p1.sites.example/${i}`);
    assert.equal(await purgeUrls(urls), 65);
    assert.deepEqual(calls.map((c) => c.body.files.length), [30, 30, 5]);
    assert.equal(calls[0]!.url, "https://api.cloudflare.com/client/v4/zones/zone1/purge_cache");
    assert.equal(calls[0]!.auth, "Bearer tok");
  });

  test("does nothing without configuration, and never throws on failure", async () => {
    delete process.env.CLOUDFLARE_PURGE_TOKEN;
    assert.equal(await purgeUrls(["https://a.example/"]), 0);
    assert.equal(calls.length, 0);
    process.env.CLOUDFLARE_PURGE_TOKEN = "tok";
    globalThis.fetch = (async () => {
      throw new Error("boom");
    }) as typeof fetch;
    assert.equal(await purgeUrls(["https://a.example/"]), 0);
  });
});
