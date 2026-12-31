import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { googleContentProvider } from "@/lib/google/content-provider";
import type { ServiceContext } from "@/lib/service/context";
import { sitePages } from "./pages";
import { writeRootFolder } from "./root-folder";
import { siteForOwner } from "./theme-config";

const url = testDatabaseUrl();
const realFetch = globalThis.fetch;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function ctx(adapter: ServiceContext["source"]["adapter"]): ServiceContext {
  return {
    actor: { sub: "owner-pages", client: "ui" },
    source: { provider: "google", accessToken: "tok", adapter },
    requestId: "req-439",
  };
}

function treeIds(tree: { type: string; fileId?: string; children?: unknown[] }[]): string[] {
  return tree.flatMap((node) => (node.type === "page" ? [node.fileId!] : treeIds((node.children ?? []) as typeof tree)));
}

describe("site-scoped All pages (#439)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });
  after(async () => {
    await closeDatabase();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites, site_pages CASCADE");
  });

  test("an unbound site lists published rows and never asks Drive for every Doc", async () => {
    await query("INSERT INTO users (sub) VALUES ('owner-pages')");
    const siteId = await siteForOwner("owner-pages");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'published01', 'index')", [siteId]);
    let listedAll = false;
    const adapter = googleContentProvider({
      listDocuments: async (_token, folderIds) => {
        if (!folderIds) listedAll = true;
        return [{ id: "leakedDoc01", name: "Other site" }];
      },
      fetchDocument: async () => ({}) as never,
      createDocument: async () => ({}) as never,
      batchUpdate: async () => undefined,
    });
    const listed = await sitePages(ctx(adapter), siteId);
    assert.equal(listed.unbound, true);
    assert.equal(listedAll, false);
    assert.deepEqual(treeIds(listed.tree), ["published01"]);
  });

  test("a bound site lists Docs in the root and discovered subfolders only", async () => {
    await query("INSERT INTO users (sub) VALUES ('owner-pages')");
    const siteId = await siteForOwner("owner-pages");
    await writeRootFolder(siteId, "folderSiteRoot01", "Site root");
    globalThis.fetch = async (input) => {
      const href = String(input);
      const parsed = new URL(href);
      if (parsed.pathname.endsWith("/folderSiteRoot01")) {
        return json({ id: "folderSiteRoot01", name: "Site root", mimeType: "application/vnd.google-apps.folder", trashed: false });
      }
      const q = parsed.searchParams.get("q") ?? "";
      if (q.includes("application/vnd.google-apps.folder") && q.includes("'folderSiteRoot01' in parents")) {
        return json({ files: [{ id: "folderSiteBlog01", name: "Blog" }] });
      }
      return json({ files: [] });
    };
    const adapter = googleContentProvider({
      listDocuments: async (_token, folderIds) => {
        assert.ok(folderIds?.includes("folderSiteRoot01"));
        assert.ok(folderIds?.includes("folderSiteBlog01"));
        return [
          { id: "docInRoot001", name: "Home", parents: ["folderSiteRoot01"] },
          { id: "docInBlog001", name: "Post", parents: ["folderSiteBlog01"] },
        ];
      },
      fetchDocument: async () => ({}) as never,
      createDocument: async () => ({}) as never,
      batchUpdate: async () => undefined,
    });
    const listed = await sitePages(ctx(adapter), siteId);
    assert.equal(listed.unbound, false);
    assert.equal(listed.folderName, "Site root");
    assert.deepEqual(treeIds(listed.tree).sort(), ["docInBlog001", "docInRoot001"]);
  });

  test("403 on a bound folder asks for Picker access and keeps published rows", async () => {
    await query("INSERT INTO users (sub) VALUES ('owner-pages')");
    const siteId = await siteForOwner("owner-pages");
    await writeRootFolder(siteId, "folderNoAccess1", "Shared");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'published01', 'about')", [siteId]);
    globalThis.fetch = async () => json({ error: "no" }, 403);
    const adapter = googleContentProvider({
      listDocuments: async () => [],
      fetchDocument: async () => ({}) as never,
      createDocument: async () => ({}) as never,
      batchUpdate: async () => undefined,
    });
    const listed = await sitePages(ctx(adapter), siteId);
    assert.equal(listed.needsPicker, true);
    assert.equal(treeIds(listed.tree).includes("published01"), true);
  });

  test("sitePages reuses snapshot and site_pages paths and surfaces collisions without Docs reads (#450)", async () => {
    await query("INSERT INTO users (sub) VALUES ('owner-pages')");
    const siteId = await siteForOwner("owner-pages");
    await writeRootFolder(siteId, "folderSiteRoot01", "Site root");
    await query("INSERT INTO site_pages (site_id, file_id, path) VALUES ($1, 'docSnapped01', 'stale-path'), ($1, 'docLiveOnly1', 'about')", [siteId]);
    await query(
      "INSERT INTO page_snapshots (file_id, revision_id, source, content_hash, page, provider) VALUES ('docSnapped01', 'r1', 'commit', 'h1', $1, 'google')",
      [JSON.stringify({ fileId: "docSnapped01", revisionId: "r1", path: "about", metadata: {}, sections: [] })],
    );
    globalThis.fetch = async (input) => {
      const parsed = new URL(String(input));
      if (parsed.pathname.endsWith("/folderSiteRoot01")) {
        return json({ id: "folderSiteRoot01", name: "Site root", mimeType: "application/vnd.google-apps.folder", trashed: false });
      }
      return json({ files: [] });
    };
    let docReads = 0;
    const adapter = googleContentProvider({
      listDocuments: async () => [
        { id: "docSnapped01", name: "Untitled 1", parents: ["folderSiteRoot01"] },
        { id: "docLiveOnly1", name: "Untitled 2", parents: ["folderSiteRoot01"] },
        { id: "docDraft0001", name: "Contact", parents: ["folderSiteRoot01"] },
      ],
      fetchDocument: async () => {
        docReads += 1;
        return {} as never;
      },
      createDocument: async () => ({}) as never,
      batchUpdate: async () => undefined,
    });
    const listed = await sitePages(ctx(adapter), siteId);
    assert.equal(docReads, 0);
    assert.deepEqual(listed.collisions, [
      {
        path: "about",
        pages: [
          { fileId: "docSnapped01", title: "Untitled 1" },
          { fileId: "docLiveOnly1", title: "Untitled 2" },
        ],
      },
    ]);
    const pages = listed.tree.filter((n) => n.type === "page");
    assert.equal(pages.find((p) => p.fileId === "docSnapped01")?.path, "about");
    assert.equal(pages.find((p) => p.fileId === "docSnapped01")?.duplicateSlug, true);
    assert.equal(pages.find((p) => p.fileId === "docLiveOnly1")?.path, "about");
    assert.equal(pages.find((p) => p.fileId === "docLiveOnly1")?.duplicateSlug, true);
    assert.equal(pages.find((p) => p.fileId === "docDraft0001")?.path, "contact");
    assert.equal(pages.find((p) => p.fileId === "docDraft0001")?.duplicateSlug, undefined);
  });
});
