import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PageSummary } from "@/lib/page/types";
import { buildPageTree, filterPageTree, folderChoices, pageStatus, pageStatusInTree } from "./page-tree";

const page = (fileId: string, title: string, extra: Partial<PageSummary> = {}): PageSummary => ({
  fileId,
  title,
  path: title.toLowerCase().replace(/\s+/g, "-"),
  revisionId: "",
  ...extra,
});

describe("page tree", () => {
  test("status: draft when never published, changed when edited since", () => {
    const published = new Set(["a", "b"]);
    assert.equal(pageStatus({ fileId: "c" }, published), "draft");
    assert.equal(pageStatus({ fileId: "a" }, published), "published");
    assert.equal(pageStatus({ fileId: "b", changed: true }, published), "changed");
  });

  test("pageStatusInTree finds a nested page and returns null when it is missing", () => {
    const tree = buildPageTree(
      [page("home", "Home"), page("about", "About", { folderId: "blog" })],
      new Set(["about"]),
      { blog: { name: "Blog" } },
    );
    assert.equal(pageStatusInTree(tree, "about"), "published");
    assert.equal(pageStatusInTree(tree, "home"), "draft");
    assert.equal(pageStatusInTree(tree, "missing"), null);
  });

  test("one shared folder stays flat, home first", () => {
    const tree = buildPageTree([page("1", "Zed", { folderId: "f" }), { ...page("2", "Home", { folderId: "f" }), path: "index" }], new Set(), { f: { name: "Site" } });
    assert.deepEqual(tree.map((n) => n.type === "page" && n.title), ["Home", "Zed"]);
  });

  test("several folders become sections; unnamed folders stay top level", () => {
    const tree = buildPageTree(
      [page("1", "Home"), page("2", "Breads", { folderId: "m" }), page("3", "Pastries", { folderId: "m" }), page("4", "Orphan", { folderId: "x" })],
      new Set(["2"]),
      { m: { name: "Menu" } },
    );
    assert.deepEqual(tree.map((n) => (n.type === "folder" ? `folder:${n.name}:${n.children.length}` : n.title)), ["Home", "Orphan", "folder:Menu:2"]);
  });

  test("filter keeps matching pages and their folders", () => {
    const tree = buildPageTree([page("1", "Home"), page("2", "Breads", { folderId: "m" }), page("3", "About", { folderId: "n" })], new Set(), { m: { name: "Menu" }, n: { name: "Info" } });
    const out = filterPageTree(tree, "bread");
    assert.equal(out.length, 1);
    assert.equal(out[0]?.type, "folder");
    assert.equal((out[0] as { name: string }).name, "Menu");
    assert.equal(filterPageTree(tree, "").length, tree.length);
  });

  test("a site folder with no pages of its own disappears; its subfolders nest", () => {
    const folders = { root: { name: "Bakery" }, menu: { name: "Menu", parent: "root" }, bread: { name: "Breads", parent: "menu" }, about: { name: "About", parent: "root" } };
    const tree = buildPageTree(
      [page("1", "Sourdough", { folderId: "bread" }), page("2", "Pastries", { folderId: "menu" }), page("3", "Team", { folderId: "about" })],
      new Set(),
      folders,
    );
    const shape = (nodes: ReturnType<typeof buildPageTree>): unknown[] => nodes.map((n) => (n.type === "page" ? n.title : { [n.name]: shape(n.children) }));
    assert.deepEqual(shape(tree), [{ About: ["Team"] }, { Menu: ["Pastries", { Breads: ["Sourdough"] }] }]);
    assert.deepEqual(folderChoices(tree).map((f) => f.name), ["About", "Menu", "Menu / Breads"]);
  });
});
