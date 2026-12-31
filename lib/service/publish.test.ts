import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import type { DocsDocument } from "@/lib/page/types";
import { lastPublishedSnapshot } from "@/lib/snapshots/store";
import { siteForOwner } from "@/lib/site/theme-config";
import { annotateChanged } from "./changes";
import { publish, type ServiceContext } from "./index";
import type { GoogleClient } from "@/lib/google/content-provider";
import { googleSource } from "@/lib/testing/source";

const url = testDatabaseUrl();
const realFetch = globalThis.fetch;

function fakeR2() {
  const objects = new Map<string, string>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(String(input));
    const match = target.pathname.match(/\/r2\/buckets\/[^/]+\/objects\/(.+)$/);
    if (!match) throw new Error(`unexpected ${target}`);
    const key = match[1]!.split("/").map(decodeURIComponent).join("/");
    if (init?.method === "PUT") objects.set(key, String(init.body ?? ""));
    if (init?.method === "DELETE") objects.delete(key);
    return new Response("{}");
  }) as typeof fetch;
  return objects;
}

function homeDoc(title: string, revisionId: string): DocsDocument {
  return {
    documentId: "doc-home",
    revisionId,
    title,
    body: { content: [{ startIndex: 1, endIndex: 7, paragraph: { elements: [{ textRun: { content: "Hello\n" } }] } }] },
    namedRanges: { "pg/node/abc": { name: "pg/node/abc", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 6 }] }] } },
  };
}

describe("public publish after a Drive rename (#452)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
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
    for (const name of ["PUBLISH_DOMAIN", "CLOUDFLARE_ACCOUNT_ID", "R2_BUCKET", "R2_API_TOKEN"]) delete process.env[name];
    await closeDatabase();
  });

  test("renaming a Doc without a body edit republishes to the new path and clears Changed", async () => {
    const objects = fakeR2();
    let title = "Home";
    let modifiedTime = "2026-12-30T10:00:00Z";
    const google: GoogleClient = {
      listDocuments: async () => [{ id: "doc-home", name: title, modifiedTime }],
      fetchDocument: async () => homeDoc(title, "rev1"),
      createDocument: async () => homeDoc(title, "rev1"),
      batchUpdate: async () => ({}),
      driveMeta: async () => ({ modifiedTime, lastModifiedBy: { name: "Pat", email: "pat@example.com" } }),
    };
    const ctx: ServiceContext = { actor: { sub: "rename-owner", client: "api" }, source: googleSource("tok", google), requestId: "r" };

    const first = await publish(ctx, "doc-home", { public: true });
    assert.equal(first.audit.errorCode, "public");
    assert.equal(first.audit.pagePath, "home");
    assert.equal(first.response.unchanged, undefined);
    const siteId = await siteForOwner("rename-owner");
    assert.ok([...objects.keys()].some((key) => key === `sites/${siteId}/home.html`), "first publish writes home.html");
    const [published] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = $2", [siteId, "doc-home"]);
    assert.equal(published?.path, "home");

    const again = await publish(ctx, "doc-home", { public: true });
    assert.equal(again.audit.errorCode, "public:unchanged");
    assert.equal(again.response.unchanged, true);

    // Drive rename updates modifiedTime and the slug, not the Docs revisionId.
    title = "Index";
    modifiedTime = "2026-12-30T11:00:00Z";
    const drifted = await annotateChanged([{ fileId: "doc-home", title, path: "index", revisionId: "rev1", modifiedTime }]);
    assert.equal(drifted[0]?.changed, true, "sidebar marks the renamed Doc Changed");

    const moved = await publish(ctx, "doc-home", { public: true });
    assert.equal(moved.audit.errorCode, "public", "a path change must not take the public:unchanged fast path");
    assert.equal(moved.response.unchanged, undefined);
    assert.equal(moved.audit.pagePath, "index");
    assert.equal(new URL(moved.response.url ?? "https://invalid.example").pathname, "/", "index is served at the site root");
    assert.ok([...objects.keys()].some((key) => key === `sites/${siteId}/index.html`), "republish writes index.html");
    assert.equal([...objects.keys()].some((key) => key === `sites/${siteId}/home.html`), false, "retireMovedPath removes home.html");
    const [movedRow] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = $2", [siteId, "doc-home"]);
    assert.equal(movedRow?.path, "index");
    const snapshot = await lastPublishedSnapshot("doc-home");
    assert.equal(snapshot?.revisionId, "rev1");
    assert.equal(snapshot?.page.path, "index");
    assert.equal(snapshot?.docModifiedTime, "2026-12-30T11:00:00.000Z");
    const cleared = await annotateChanged([{ fileId: "doc-home", title, path: "index", revisionId: "rev1", modifiedTime }]);
    assert.equal(cleared[0]?.changed, false, "Changed clears once the new Drive time is snapshotted");
  });
});
