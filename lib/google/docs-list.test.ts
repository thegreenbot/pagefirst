import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { getDriveFile, listChildFolders, listDocuments, listFolderTree } from "./docs";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("Drive listing for a site folder (#439)", () => {
  test("listDocuments asks for non-trashed Docs and scopes to folders", async () => {
    const seen: string[] = [];
    globalThis.fetch = async (input) => {
      seen.push(String(input));
      return json({ files: [{ id: "docLive0001", name: "Live", parents: ["folderSiteRoot01"] }] });
    };
    const files = await listDocuments("tok", ["folderSiteRoot01", "bad"]);
    assert.equal(files.length, 1);
    assert.match(seen[0] ?? "", /trashed/);
    assert.match(decodeURIComponent(seen[0] ?? ""), /'folderSiteRoot01' in parents/);
    assert.doesNotMatch(decodeURIComponent(seen[0] ?? ""), /'bad'/);
  });

  test("listDocuments with no safe folder ids returns nothing", async () => {
    globalThis.fetch = async () => {
      throw new Error("should not list");
    };
    assert.deepEqual(await listDocuments("tok", ["no"]), []);
  });

  test("bounded BFS walks child folders and stops at the cap", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/folderSiteRoot01")) {
        return json({ id: "folderSiteRoot01", name: "Root", mimeType: "application/vnd.google-apps.folder", trashed: false });
      }
      const q = url.searchParams.get("q") ?? "";
      if (q.includes("'folderSiteRoot01' in parents")) {
        return json({
          files: Array.from({ length: 30 }, (_, i) => ({ id: `folderChild${String(i).padStart(4, "0")}`, name: `Child ${i}` })),
        });
      }
      return json({ files: [] });
    };
    const tree = await listFolderTree("tok", "folderSiteRoot01");
    assert.equal(tree.folderIds[0], "folderSiteRoot01");
    assert.equal(tree.folderIds.length, 25);
    assert.equal(tree.folders.folderChild0000?.parent, "folderSiteRoot01");
  });

  test("listChildFolders asks for non-trashed folders under the parent", async () => {
    let query = "";
    globalThis.fetch = async (input) => {
      query = new URL(String(input)).searchParams.get("q") ?? "";
      return json({ files: [{ id: "folderSiteBlog01", name: "Blog" }] });
    };
    const children = await listChildFolders("tok", "folderSiteRoot01");
    assert.deepEqual(children, [{ id: "folderSiteBlog01", name: "Blog" }]);
    assert.match(query, /trashed = false/);
    assert.match(query, /application\/vnd.google-apps.folder/);
  });

  test("getDriveFile surfaces 403 and 404", async () => {
    globalThis.fetch = async () => json({ error: "no" }, 403);
    await assert.rejects(() => getDriveFile("tok", "folderNoAccess1"), /\(403\)/);
    globalThis.fetch = async () => json({ error: "no" }, 404);
    await assert.rejects(() => getDriveFile("tok", "folderMissing01"), /\(404\)/);
  });
});
