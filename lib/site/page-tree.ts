import type { PageSummary } from "@/lib/page/types";

/** Where a page stands relative to the live site (#410). */
export type PageStatus = "published" | "changed" | "draft";

export type TreePage = {
  type: "page";
  fileId: string;
  title: string;
  path: string;
  status: PageStatus;
  modifiedTime?: string;
  folderId?: string;
  duplicateSlug?: boolean;
};
export type TreeFolder = { type: "folder"; id: string; name: string; children: TreeNode[] };
export type TreeNode = TreePage | TreeFolder;
export type FolderMap = Readonly<Record<string, { name: string; parent?: string }>>;
export type SlugCollision = { path: string; pages: { fileId: string; title: string }[] };

/** Finds URL paths shared by two or more distinct pages within a site (#450). */
export function slugCollisions(pages: readonly Pick<PageSummary, "fileId" | "title" | "path">[]): SlugCollision[] {
  const byPath = new Map<string, Map<string, string>>();
  for (const page of pages) {
    if (!page.path) continue;
    let group = byPath.get(page.path);
    if (!group) {
      group = new Map();
      byPath.set(page.path, group);
    }
    if (!group.has(page.fileId)) {
      group.set(page.fileId, page.title || "Untitled");
    }
  }
  return [...byPath.entries()]
    .filter(([, group]) => group.size > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, group]) => ({
      path,
      pages: [...group.entries()]
        .map(([fileId, title]) => ({ fileId, title }))
        .sort((a, b) => a.title.localeCompare(b.title) || a.fileId.localeCompare(b.fileId)),
    }));
}

/**
 * Draft: never published. Changed: published, but edited since (in Pagefirst or in the Doc).
 * `published` is the set of file ids with a stored published page for the site.
 */
export function pageStatus(page: Pick<PageSummary, "fileId" | "changed">, published: ReadonlySet<string>): PageStatus {
  if (!published.has(page.fileId)) return "draft";
  return page.changed ? "changed" : "published";
}

const sortPages = (a: TreePage, b: TreePage) => Number(b.path === "index") - Number(a.path === "index") || a.title.localeCompare(b.title);

/**
 * Sections mirror the Drive folders the pages sit in, nested when a folder's parent is also
 * known. The site's top folder (a single root that holds no pages itself) is not a section:
 * its children move up. Pages whose folder is unknown stay at the top. The home page sorts
 * first, then pages by title; folders come after pages.
 */
export function buildPageTree(pages: readonly PageSummary[], published: ReadonlySet<string>, folders: FolderMap = {}): TreeNode[] {
  const colliding = new Set(slugCollisions(pages).map((entry) => entry.path));
  const direct = new Map<string, TreePage[]>();
  const top: TreePage[] = [];
  for (const page of pages) {
    const leaf: TreePage = {
      type: "page",
      fileId: page.fileId,
      title: page.title || "Untitled",
      path: page.path,
      status: pageStatus(page, published),
      ...(page.modifiedTime ? { modifiedTime: page.modifiedTime } : {}),
      ...(page.folderId && folders[page.folderId] ? { folderId: page.folderId } : {}),
      ...(colliding.has(page.path) ? { duplicateSlug: true } : {}),
    };
    if (!leaf.folderId) top.push(leaf);
    else direct.set(leaf.folderId, [...(direct.get(leaf.folderId) ?? []), leaf]);
  }
  // A folder is in the tree if it holds pages or is the known parent of one that does.
  const used = new Set<string>();
  for (const id of direct.keys()) {
    for (let at: string | undefined = id, hops = 0; at && folders[at] && hops < 4; at = folders[at]!.parent, hops++) used.add(at);
  }
  const build = (id: string): TreeFolder => {
    const children = (direct.get(id) ?? []).sort(sortPages);
    const subfolders = [...used].filter((other) => folders[other]!.parent === id).map(build).sort((x, y) => x.name.localeCompare(y.name));
    return { type: "folder", id, name: folders[id]!.name, children: [...children, ...subfolders] };
  };
  const roots = [...used].filter((id) => !folders[id]!.parent || !used.has(folders[id]!.parent!));
  let nodes: TreeNode[] = roots.map(build).sort((x, y) => x.name.localeCompare(y.name));
  // One root that holds no pages itself is the site's folder: show what is inside it.
  const only = nodes.length === 1 && top.length === 0 ? (nodes[0] as TreeFolder) : null;
  if (only && !direct.has(only.id)) nodes = only.children;
  // One folder holds everything: that is the site's root folder, not a section.
  if (nodes.length === 1 && nodes[0]!.type === "folder" && top.length === 0 && !(nodes[0] as TreeFolder).children.some((child) => child.type === "folder")) {
    return (nodes[0] as TreeFolder).children;
  }
  return [...top.sort(sortPages), ...nodes.filter((node) => node.type === "page"), ...nodes.filter((node) => node.type === "folder")];
}

/** Keeps pages whose title or path matches, and the folders that still hold one. Blank query keeps everything. */
export function filterPageTree(tree: readonly TreeNode[], queryText: string): TreeNode[] {
  const needle = queryText.trim().toLowerCase();
  if (!needle) return [...tree];
  const hit = (page: TreePage) => page.title.toLowerCase().includes(needle) || page.path.toLowerCase().includes(needle);
  return tree.flatMap<TreeNode>((node) => {
    if (node.type === "page") return hit(node) ? [node] : [];
    if (node.name.toLowerCase().includes(needle)) return [node];
    const children = filterPageTree(node.children, queryText);
    return children.length ? [{ ...node, children }] : [];
  });
}

/** Every folder in the tree with a "Parent / Child" label, for the Move to… menu. */
export function folderChoices(tree: readonly TreeNode[], prefix = ""): { id: string; name: string }[] {
  return tree.flatMap((node) =>
    node.type === "folder" ? [{ id: node.id, name: `${prefix}${node.name}` }, ...folderChoices(node.children, `${prefix}${node.name} / `)] : [],
  );
}

/** Pages in tree order, for the editor switcher. */
export function pagesInTree(tree: readonly TreeNode[]): { fileId: string; title: string; path: string }[] {
  return tree.flatMap((node) => (node.type === "page" ? [{ fileId: node.fileId, title: node.title, path: node.path }] : pagesInTree(node.children)));
}
