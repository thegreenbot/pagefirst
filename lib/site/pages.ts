import { databaseConfigured, query } from "@/lib/db/client";
import * as service from "@/lib/service";
import type { ServiceContext } from "@/lib/service";
import { buildPageTree, type TreeNode } from "./page-tree";

export type SitePages = { siteId: string; sample: boolean; total: number; tree: TreeNode[] };

/** The site's pages as a tree with a status on each page (#410). `ctx.siteId` picks the site. */
export async function sitePages(ctx: ServiceContext, siteId: string): Promise<SitePages> {
  const library = await service.listPages(ctx);
  const published = new Set<string>();
  if (databaseConfigured()) {
    const rows = await query<{ file_id: string }>("SELECT file_id FROM site_pages WHERE site_id = $1 AND provider = $2", [siteId, ctx.source.provider]);
    for (const row of rows) published.add(row.file_id);
  }
  const folders = await service.listPageFolders(ctx, library.pages);
  return { siteId, sample: library.sample, total: library.pages.length, tree: buildPageTree(library.pages, published, folders) };
}
