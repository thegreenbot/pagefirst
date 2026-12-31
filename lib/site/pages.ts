import { databaseConfigured, query } from "@/lib/db/client";
import { slugify } from "@/lib/content/slug";
import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { listFolderTree } from "@/lib/google/docs";
import * as service from "@/lib/service";
import { isSampleContext, type ServiceContext } from "@/lib/service";
import { annotateChanged } from "@/lib/service/changes";
import { contentToken, providerFor } from "@/lib/service/provider";
import type { PageSummary } from "@/lib/page/types";
import { buildPageTree, slugCollisions, type FolderMap, type SlugCollision, type TreeNode } from "./page-tree";
import type { ProviderId } from "@/lib/content/provider";
import { listMemorySitePages, memorySitePagesEnabled } from "./memory-pages";
import { readRootFolder, siteDisplayName } from "./root-folder";

export type SitePages = {
  siteId: string;
  siteName: string;
  sample: boolean;
  total: number;
  tree: TreeNode[];
  collisions: SlugCollision[];
  folderId: string | null;
  folderName: string | null;
  unbound: boolean;
  needsPicker: boolean;
  canChangeFolder: boolean;
};

function statusOf(error: unknown): number | null {
  if (error instanceof Error) {
    const match = /\((\d{3})\)/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return null;
}

async function publishedPaths(siteId: string, provider: string): Promise<Map<string, string>> {
  const published = new Map<string, string>();
  if (memorySitePagesEnabled()) {
    for (const row of listMemorySitePages(siteId, provider as ProviderId)) published.set(row.fileId, row.path);
    return published;
  }
  if (!databaseConfigured()) return published;
  const rows = await query<{ file_id: string; path: string }>("SELECT file_id, path FROM site_pages WHERE site_id = $1 AND provider = $2", [siteId, provider]);
  for (const row of rows) published.set(row.file_id, row.path);
  return published;
}

/** Published rows for an unbound site, so existing live pages stay visible (#439). */
async function publishedSummaries(siteId: string, provider: string): Promise<PageSummary[]> {
  if (memorySitePagesEnabled()) {
    return listMemorySitePages(siteId, provider as ProviderId).map((row) => ({
      fileId: row.fileId,
      path: row.path,
      title: row.path === "index" ? "Home" : row.path,
      revisionId: row.revisionId ?? "",
    }));
  }
  if (!databaseConfigured()) return [];
  const rows = await query<{ file_id: string; path: string }>(
    "SELECT file_id, path FROM site_pages WHERE site_id = $1 AND provider = $2 ORDER BY published_at DESC, file_id",
    [siteId, provider],
  );
  return rows.map((row) => ({ fileId: row.file_id, path: row.path, title: row.path === "index" ? "Home" : row.path, revisionId: "" }));
}

async function annotate(ctx: ServiceContext, summaries: PageSummary[], publishedMap: ReadonlyMap<string, string>): Promise<PageSummary[]> {
  if (databaseConfigured()) return annotateChanged(summaries, ctx.source.provider, publishedMap);
  if (!devMockEnabled()) {
    return summaries.map((page) => {
      const path = publishedMap.get(page.fileId) ?? page.path;
      return path === page.path ? page : { ...page, path };
    });
  }
  const mock = devMockDocs();
  return summaries.map((page) => {
    const path = mock.resolvedPath(page.fileId) ?? publishedMap.get(page.fileId) ?? page.path;
    const changed = mock.driftOf(page.fileId) ? true : undefined;
    return { ...page, path, ...(changed ? { changed } : {}) };
  });
}

async function folderTree(ctx: ServiceContext, token: string, rootId: string): Promise<{ folderIds: string[]; folders: FolderMap }> {
  if (devMockEnabled()) {
    const tree = devMockDocs().client().listFolderTree;
    if (tree) return tree(token, rootId);
  }
  return listFolderTree(token, rootId);
}

function emptyPayload(base: Omit<SitePages, "total" | "tree" | "collisions" | "sample">, pages: PageSummary[], published: Set<string>, folders: FolderMap = {}): SitePages {
  return {
    ...base,
    sample: false,
    total: pages.length,
    tree: buildPageTree(pages, published, folders),
    collisions: slugCollisions(pages),
  };
}

/**
 * The site's pages as a tree with a status on each page (#410, #439).
 * Bound sites list Docs in the Drive root tree. Unbound sites never list every
 * Drive Doc; they show published `site_pages` rows and a setup prompt.
 */
export async function sitePages(ctx: ServiceContext, siteId: string, options: { canChangeFolder?: boolean; libraryWhenUnbound?: boolean } = {}): Promise<SitePages> {
  const siteName = await siteDisplayName(siteId);
  const binding = await readRootFolder(siteId);
  const publishedMap = await publishedPaths(siteId, ctx.source.provider);
  const published = new Set(publishedMap.keys());
  const canChangeFolder = options.canChangeFolder === true;
  const meta = {
    siteId,
    siteName,
    folderId: binding.folderId,
    folderName: binding.folderName,
    unbound: !binding.folderId,
    needsPicker: false,
    canChangeFolder,
  };

  if (isSampleContext(ctx)) {
    const library = await service.listPages(ctx);
    return {
      ...meta,
      sample: true,
      total: library.pages.length,
      tree: buildPageTree(library.pages, published, {}),
      collisions: slugCollisions(library.pages),
      unbound: true,
      canChangeFolder: false,
    };
  }

  if (!binding.folderId) {
    // All pages stays site-scoped. The editor switcher still lists drafts the
    // account can open until a root folder is bound (#439).
    if (options.libraryWhenUnbound) {
      const library = await service.listPages(ctx, { fallbackPaths: publishedMap });
      const folders = await service.listPageFolders(ctx, library.pages);
      return { ...emptyPayload(meta, library.pages, published, folders), sample: library.sample };
    }
    const pages = await annotate(ctx, await publishedSummaries(siteId, ctx.source.provider), publishedMap);
    return emptyPayload(meta, pages, published);
  }

  try {
    const token = contentToken(ctx);
    const tree = await folderTree(ctx, token, binding.folderId);
    const allowed = ctx.source.folderIds?.filter((id) => tree.folderIds.includes(id));
    const listIds = allowed ?? tree.folderIds;
    const files = await providerFor(ctx).listPages(token, listIds);
    const pages = await annotate(ctx, files.map((file) => ({ ...file, path: file.path || slugify(file.title) })), publishedMap);
    const folders = Object.keys(tree.folders).length ? tree.folders : await service.listPageFolders(ctx, pages);
    return emptyPayload({ ...meta, folderName: binding.folderName ?? tree.folders[binding.folderId]?.name ?? null, unbound: false }, pages, published, folders);
  } catch (error) {
    const status = statusOf(error);
    if (status === 403 || status === 404) {
      const pages = await annotate(ctx, await publishedSummaries(siteId, ctx.source.provider), publishedMap);
      return emptyPayload({ ...meta, unbound: false, needsPicker: true }, pages, published);
    }
    throw error;
  }
}
