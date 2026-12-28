import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { handleSiteRequest, type R2BucketLike } from "@/lib/publish/site-worker";
import { marketingPages } from "./pages";
import { publishMarketingSite } from "./publish";
import { MARKETING_SITE_ID } from "./site";

const url = testDatabaseUrl();
const realFetch = globalThis.fetch;

function fakeR2() {
  const objects = new Map<string, { body: string; type: string | null; csp: string | null }>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(String(input));
    const match = target.pathname.match(/\/r2\/buckets\/[^/]+\/objects\/(.+)$/);
    if (!match) throw new Error(`unexpected ${target}`);
    const key = match[1]!.split("/").map(decodeURIComponent).join("/");
    const headers = new Headers(init?.headers);
    if (init?.method === "PUT") {
      objects.set(key, {
        body: String(init.body),
        type: headers.get("content-type"),
        csp: headers.get("cf-r2-meta-csp"),
      });
    }
    if (init?.method === "DELETE") objects.delete(key);
    return new Response("{}");
  }) as typeof fetch;
  const bucket: R2BucketLike = {
    async get(key) {
      const file = objects.get(key);
      if (!file) return null;
      return {
        body: new Response(file.body).body,
        httpEtag: '"x"',
        httpMetadata: { contentType: file.type ?? undefined },
        customMetadata: file.csp ? { csp: file.csp } : undefined,
        text: async () => file.body,
      };
    },
  };
  return { objects, bucket };
}

describe("publishMarketingSite Drive guard (#355)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
    process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
    process.env.R2_BUCKET = "pagefirst-sites";
    process.env.R2_API_TOKEN = "r2-token";
    process.env.PUBLISH_DOMAIN = "sites.example";
    process.env.MARKETING_URL = "https://pagefirst.io";
    process.env.APP_URL = "https://app.pagefirst.io";
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  after(async () => {
    for (const name of ["CLOUDFLARE_ACCOUNT_ID", "R2_BUCKET", "R2_API_TOKEN", "PUBLISH_DOMAIN", "MARKETING_URL", "APP_URL"]) {
      delete process.env[name];
    }
    await closeDatabase();
  });

  test("seeds a fresh database and then leaves Drive-backed page bodies alone", async () => {
    await query("INSERT INTO users (sub) VALUES ('owner') ON CONFLICT (sub) DO NOTHING");
    await query("INSERT INTO sites (id, owner_sub) VALUES ($1, 'owner') ON CONFLICT (id) DO NOTHING", [MARKETING_SITE_ID]);
    const r2 = fakeR2();
    const first = await publishMarketingSite();
    assert.ok(first.uploaded >= 3);
    const homeKey = `sites/${MARKETING_SITE_ID}/index.html`;
    assert.ok(r2.objects.get(homeKey)?.body.includes("Google Doc"));

    r2.objects.set(homeKey, { body: "<p>live owner edit</p>", type: "text/html", csp: null });
    await query("INSERT INTO site_pages (site_id, file_id, path, provider) VALUES ($1, 'docHomeSeed01', 'index', 'google')", [MARKETING_SITE_ID]);
    await query("INSERT INTO site_pages (site_id, file_id, path, provider) VALUES ($1, 'docPriceSeed1', 'pricing', 'google')", [MARKETING_SITE_ID]);
    await query("INSERT INTO site_pages (site_id, file_id, path, provider) VALUES ($1, 'docDocsSeed01', 'docs', 'google')", [MARKETING_SITE_ID]);

    const second = await publishMarketingSite();
    assert.equal(second.uploaded, 0);
    assert.equal(r2.objects.get(homeKey)?.body, "<p>live owner edit</p>");
    const env = { SITES: r2.bucket };
    const served = await handleSiteRequest(new Request("https://pagefirst.io/"), env);
    assert.equal(await served.text(), "<p>live owner edit</p>");
    assert.equal(marketingPages().length, 3);
  });

  test("still seeds a path that has no site_pages row", async () => {
    await query("DELETE FROM site_pages WHERE site_id = $1 AND path = 'docs'", [MARKETING_SITE_ID]);
    const r2 = fakeR2();
    r2.objects.set(`sites/${MARKETING_SITE_ID}/index.html`, { body: "<p>live owner edit</p>", type: "text/html", csp: null });
    const result = await publishMarketingSite();
    assert.ok(result.uploaded >= 1);
    assert.equal(r2.objects.get(`sites/${MARKETING_SITE_ID}/index.html`)?.body, "<p>live owner edit</p>");
    assert.ok(r2.objects.get(`sites/${MARKETING_SITE_ID}/docs.html`)?.body.includes("Docs"));
  });
});
