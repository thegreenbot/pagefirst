import type { PageSummary } from "@/lib/page/types";

/** Where a page stands relative to the live site (#410). */
export type PageStatus = "published" | "changed" | "draft";

export type TreePage = { type: "page"; fileId: string; title: string; path: string; status: PageStatus; modifiedTime?: string };
export type TreeFolder = { type: "folder"; id: string; name: string; children: TreePage[] };
export type TreeNode = TreePage | TreeFolder;

/**
 * Draft: never published. Changed: published, but edited since (in Pagefirst or in the Doc).
 * `published` is the set of file ids with a stored published page for the site.
 */
export function pageStatus(page: Pick<PageSummary, "fileId" | "changed">, published: ReadonlySet<string>): PageStatus {
  if (!published.has(page.fileId)) return "draft";
  return page.changed ? "changed" : "published";
}

/**
 * Sections mirror the Drive folders the pages sit in. Pages whose folder is unknown
 * (or the only folder there is) stay at the top level. The home page sorts first,
 * then pages by title.
 */
export function buildPageTree(
  pages: readonly PageSummary[],
  published: ReadonlySet<string>,
  folderNames: Readonly<Record<string, string>> = {},
): TreeNode[] {
  const leaves = pages.map<TreePage & { folderId?: string }>((page) => ({
    type: "page",
    fileId: page.fileId,
    title: page.title || "Untitled",
    path: page.path,
    status: pageStatus(page, published),
    ...(page.modifiedTime ? { modifiedTime: page.modifiedTime } : {}),
    ...(page.folderId && folderNames[page.folderId] ? { folderId: page.folderId } : {}),
  }));
  const sort = (a: TreePage, b: TreePage) => Number(b.path === "index") - Number(a.path === "index") || a.title.localeCompare(b.title);
  const groups = new Map<string, TreePage[]>();
  const top: TreePage[] = [];
  for (const leaf of leaves) {
    const { folderId, ...page } = leaf;
    if (!folderId) top.push(page);
    else groups.set(folderId, [...(groups.get(folderId) ?? []), page]);
  }
  // One folder holds everything: that is the site's root folder, not a section.
  if (groups.size === 1 && top.length === 0) return [...groups.values()][0]!.sort(sort);
  const folders = [...groups.entries()]
    .map<TreeFolder>(([id, children]) => ({ type: "folder", id, name: folderNames[id]!, children: children.sort(sort) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...top.sort(sort), ...folders];
}

/** Keeps pages whose title or path matches, and the folders that still hold one. Blank query keeps everything. */
export function filterPageTree(tree: readonly TreeNode[], queryText: string): TreeNode[] {
  const needle = queryText.trim().toLowerCase();
  if (!needle) return [...tree];
  const hit = (page: TreePage) => page.title.toLowerCase().includes(needle) || page.path.toLowerCase().includes(needle);
  return tree.flatMap<TreeNode>((node) => {
    if (node.type === "page") return hit(node) ? [node] : [];
    if (node.name.toLowerCase().includes(needle)) return [node];
    const children = node.children.filter(hit);
    return children.length ? [{ ...node, children }] : [];
  });
}
