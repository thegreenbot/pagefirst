import assert from "node:assert/strict";
import test from "node:test";
import { handleSiteRequest } from "@/lib/publish/site-worker";
import { marketingWorkerEnv, resetMarketingBucket } from "./bucket";
import { marketingPages } from "./pages";
import { isMarketingHostname, isMarketingPagePath, MARKETING_SITE_ID } from "./site";

test("marketing paths and hosts", () => {
  assert.equal(isMarketingPagePath("/"), true);
  assert.equal(isMarketingPagePath("/pricing"), true);
  assert.equal(isMarketingPagePath("/privacy"), false);
  assert.equal(isMarketingHostname("127.0.0.1"), true);
  assert.equal(isMarketingHostname("pagefirst.io", { APP_URL: "https://app.pagefirst.io" }), true);
  assert.equal(isMarketingHostname("app.pagefirst.io", { APP_URL: "https://app.pagefirst.io", MARKETING_URL: "https://pagefirst.io" }), false);
});

test("marketing pages render and serve through the site worker", async () => {
  resetMarketingBucket();
  assert.equal(marketingPages().length, 3);
  const env = marketingWorkerEnv({ APP_URL: "https://app.pagefirst.io" }, "127.0.0.1");
  const home = await handleSiteRequest(new Request("https://127.0.0.1/"), env);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Google Doc/);
  assert.match(html, /Open the editor|\/library/);
  const pricing = await handleSiteRequest(new Request("https://127.0.0.1/pricing"), env);
  assert.equal(pricing.status, 200);
  assert.match(await pricing.text(), /To be announced/);
  const docs = await handleSiteRequest(new Request("https://127.0.0.1/docs"), env);
  assert.equal(docs.status, 200);
  assert.match(await docs.text(), /MCP|Docs/);
  const host = await env.SITES.get("hosts/127.0.0.1");
  assert.equal(host && (await host.text()), MARKETING_SITE_ID);
});

test("unknown asset keys fall through so preview images are not claimed", async () => {
  resetMarketingBucket();
  const { serveMarketingSite } = await import("./serve");
  const miss = await serveMarketingSite(new Request("https://127.0.0.1/assets/img/deadbeefdeadbeef-640.webp"));
  assert.equal(miss, null);
});
