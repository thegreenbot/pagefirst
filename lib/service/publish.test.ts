import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { MockDocs } from "@/lib/dev/mock-docs";
import { handleSiteRequest, type R2BucketLike } from "@/lib/publish/site-worker";
import { findPublishedPathConflict } from "@/lib/publish/sites";
import { recordMemorySitePage, resetMemorySitePages } from "@/lib/site/memory-pages";
import { siteForOwner } from "@/lib/site/theme-config";
import { googleSource } from "@/lib/testing/source";
import type { DocsDocument } from "@/lib/page/types";
import { commit, getPage, publish, ServiceError, type ServiceContext } from "./index";

const url = testDatabaseUrl();
const realFetch = globalThis.fetch;

function makeDoc(id: string, fileName: string, heading: string): DocsDocument {
  return {
    documentId: id,
    title: fileName,
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        {
          startIndex: 1,
          endIndex: heading.length + 2,
          paragraph: {
            elements: [{ textRun: { content: `${heading}\n` } }],
            paragraphStyle: { namedStyleType: "HEADING_1" },
          },
        },
      ],
    },
  };
}

function fakeR2() {
  const objects = new Map<string, { body: string; type: string | null }>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(String(input));
    const match = target.pathname.match(/\/r2\/buckets\/[^/]+\/objects\/(.+)$/);
    if (!match) throw new Error(`unexpected ${target}`);
    const key = match[1]!.split("/").map(decodeURIComponent).join("/");
    const headers = new Headers(init?.headers);
    if (init?.method === "PUT") {
      objects.set(key, { body: String(init.body), type: headers.get("content-type") });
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
        customMetadata: undefined,
        text: async () => file.body,
      };
    },
  };
  return { objects, bucket };
}

describe("publish slug resolution and collisions (memory mode, #450)", () => {
  const env = process.env as Record<string, string | undefined>;
  const savedMock = env.PAGEFIRST_DEV_MOCK;
  const savedDb = env.DATABASE_URL;
  const savedNodeEnv = env.NODE_ENV;
  const savedClientId = env.GOOGLE_CLIENT_ID;
  const savedClientSecret = env.GOOGLE_CLIENT_SECRET;

  beforeEach(() => {
    resetMemorySitePages();
    env.PAGEFIRST_DEV_MOCK = "1";
    env.NODE_ENV = "test";
    delete env.DATABASE_URL;
    env.GOOGLE_CLIENT_ID = "id";
    env.GOOGLE_CLIENT_SECRET = "secret";
  });

  afterEach(() => {
    resetMemorySitePages();
    if (savedMock === undefined) delete env.PAGEFIRST_DEV_MOCK;
    else env.PAGEFIRST_DEV_MOCK = savedMock;
    if (savedDb === undefined) delete env.DATABASE_URL;
    else env.DATABASE_URL = savedDb;
    if (savedNodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = savedNodeEnv;
    if (savedClientId === undefined) delete env.GOOGLE_CLIENT_ID;
    else env.GOOGLE_CLIENT_ID = savedClientId;
    if (savedClientSecret === undefined) delete env.GOOGLE_CLIENT_SECRET;
    else env.GOOGLE_CLIENT_SECRET = savedClientSecret;
  });

  test("findPublishedPathConflict and publish() refuse duplicate slugs in dev-mock memory mode", async () => {
    recordMemorySitePage("site_mem", { fileId: "docFirst01", path: "about", revisionId: "r1" });
    assert.deepEqual(await findPublishedPathConflict("site_mem", "about", "docSecond1"), {
      fileId: "docFirst01",
      provider: "google",
    });
    assert.equal(await findPublishedPathConflict("site_mem", "about", "docFirst01"), null);
    assert.equal(await findPublishedPathConflict("site_mem", "contact", "docSecond1"), null);

    const mock = new MockDocs();
    mock.load(makeDoc("docSecond1", "Untitled", "About"), { id: "docSecond1" });
    const ctx: ServiceContext = {
      actor: { sub: "mem-user", client: "ui" },
      source: googleSource("tok", mock.client()),
      siteId: "site_mem",
      requestId: "req-mem",
    };

    await assert.rejects(
      () => publish(ctx, "docSecond1", { public: true }),
      (error: unknown) =>
        error instanceof ServiceError &&
        error.code === "conflict" &&
        error.status === 409 &&
        error.message.includes('"/about"'),
    );
  });
});

describe("publish slug resolution, retirement, and collisions (Postgres, #450)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.PUBLISH_DOMAIN = "sites.example";
    process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
    process.env.R2_BUCKET = "pagefirst-sites";
    process.env.R2_API_TOKEN = "r2-token";
    await resetTestDatabase(url!);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    for (const name of ["PUBLISH_DOMAIN", "CLOUDFLARE_ACCOUNT_ID", "R2_BUCKET", "R2_API_TOKEN"]) {
      delete process.env[name];
    }
    await closeDatabase();
  });

  test("publishes to resolved slug, retires old path on change/clear, ignores stale renderKey on path mismatch, and blocks collisions", async () => {
    const r2 = fakeR2();
    const env = { SITES: r2.bucket };
    await query("INSERT INTO users (sub) VALUES ('slug-owner')");
    const siteId = await siteForOwner("slug-owner");

    const mock = new MockDocs();
    mock.load(makeDoc("docAlpha01", "Untitled Document", "Welcome Page"), { id: "docAlpha01" });
    mock.load(makeDoc("docBeta001", "Another File", "Other Page"), { id: "docBeta001" });
    const ctx: ServiceContext = {
      actor: { sub: "slug-owner", client: "ui" },
      source: googleSource("tok", mock.client()),
      siteId,
      requestId: "req-slug",
    };

    // Initial publish uses the H1 title slug instead of the Drive filename.
    const first = await publish(ctx, "docAlpha01", { public: true });
    assert.ok(first.response.url?.endsWith("/welcome-page"), first.response.url);
    assert.equal((await handleSiteRequest(new Request(first.response.url!), env)).status, 200);
    const [row1] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = 'docAlpha01'", [siteId]);
    assert.equal(row1?.path, "welcome-page");

    // Changing slug via commit and republishing retires the old URL and updates site_pages.path.
    const loaded1 = await getPage(ctx, "docAlpha01");
    const renamed = await commit(ctx, "docAlpha01", loaded1!.page.revisionId, [
      { op: "setMetadata", key: "slug", value: "about" },
    ]);
    assert.equal(renamed.ok, true);
    const second = await publish(ctx, "docAlpha01", { public: true });
    assert.ok(second.response.url?.endsWith("/about"), second.response.url);
    assert.equal((await handleSiteRequest(new Request(second.response.url!), env)).status, 200);
    assert.equal((await handleSiteRequest(new Request(first.response.url!), env)).status, 404);
    const [row2] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = 'docAlpha01'", [siteId]);
    assert.equal(row2?.path, "about");

    // Same renderKey with a mismatched stored path must NOT short-circuit as unchanged.
    await query("UPDATE site_pages SET path = 'stale-path' WHERE site_id = $1 AND file_id = 'docAlpha01'", [siteId]);
    const repaired = await publish(ctx, "docAlpha01", { public: true });
    assert.equal(repaired.response.unchanged, undefined);
    assert.ok(repaired.response.url?.endsWith("/about"), repaired.response.url);
    const [rowRepaired] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = 'docAlpha01'", [siteId]);
    assert.equal(rowRepaired?.path, "about");

    // Publishing a second page whose resolved slug collides with /about fails with 409 conflict.
    const betaLoaded = await getPage(ctx, "docBeta001");
    const betaSlug = await commit(ctx, "docBeta001", betaLoaded!.page.revisionId, [
      { op: "setMetadata", key: "slug", value: "about" },
    ]);
    assert.equal(betaSlug.ok, true);
    await assert.rejects(
      () => publish(ctx, "docBeta001", { public: true }),
      (error: unknown) =>
        error instanceof ServiceError &&
        error.code === "conflict" &&
        error.status === 409 &&
        error.message.includes('"/about"') &&
        error.message.includes("Welcome Page"),
    );
    const [stillAlpha] = await query<{ file_id: string }>("SELECT file_id FROM site_pages WHERE site_id = $1 AND path = 'about'", [siteId]);
    assert.equal(stillAlpha?.file_id, "docAlpha01");
    assert.equal((await handleSiteRequest(new Request(second.response.url!), env)).status, 200);

    // Clearing slug reverts to the page title slug and retires /about.
    const loaded2 = await getPage(ctx, "docAlpha01");
    const cleared = await commit(ctx, "docAlpha01", loaded2!.page.revisionId, [
      { op: "setMetadata", key: "slug", value: "" },
    ]);
    assert.equal(cleared.ok, true);
    const third = await publish(ctx, "docAlpha01", { public: true });
    assert.ok(third.response.url?.endsWith("/welcome-page"), third.response.url);
    assert.equal((await handleSiteRequest(new Request(third.response.url!), env)).status, 200);
    assert.equal((await handleSiteRequest(new Request(second.response.url!), env)).status, 404);
    const [row3] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = 'docAlpha01'", [siteId]);
    assert.equal(row3?.path, "welcome-page");
  });
});
