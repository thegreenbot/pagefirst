import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { slugify } from "@/lib/content/slug";
import { databaseConfigured, query } from "@/lib/db/client";
import { DEV_MOCK_SUB } from "@/lib/dev/identity";
import { devMockMemory } from "@/lib/dev/memory";
import { ServiceError, type ServiceContext } from "@/lib/service/context";
import { adoptPage, commit, createPage, getPage } from "@/lib/service/pages";
import { publish } from "@/lib/service/publish";
import { providerFor } from "@/lib/service/provider";
import { listMemorySitePages, memorySitePagePaths, memorySitePagesEnabled, recordMemorySitePage } from "@/lib/site/memory-pages";
import { boundRootFolderId } from "@/lib/site/root-folder";
import { recordSitePage } from "@/lib/site/theme-preview";
import { pageHasSeedContent } from "./ops";
import { marketingPages } from "./pages";
import { MARKETING_SITE_ID } from "./site";

/**
 * One-time seed of pagefirst.io into real Google Docs (#355). The signed-in
 * owner of `site_pagefirst` creates `/`, `/pricing` and `/docs` in the site's
 * bound Drive folder, writes the TypeScript seeds through the Docs commit
 * path, publishes them, and records `site_pages` so later deploys stop
 * overwriting live edits. `/privacy` and `/terms` stay on Next.js.
 */

export const MARKETING_SEED_PATHS = ["index", "pricing", "docs"] as const;
export type MarketingSeedPath = (typeof MARKETING_SEED_PATHS)[number];

export type MarketingSeedPage = { path: MarketingSeedPath; fileId: string; created: boolean };

export type MarketingSeedResult = {
  siteId: string;
  created: MarketingSeedPage[];
  skipped: MarketingSeedPage[];
  missing: MarketingSeedPath[];
};

export type MarketingSeedStatus = {
  siteId: string;
  owner: boolean;
  bound: boolean;
  folderId: string | null;
  missing: MarketingSeedPath[];
  seeded: MarketingSeedPath[];
};

export class MarketingSeedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MarketingSeedError";
  }
}

/** Drive title whose slug is the published path: `/` → `index`, `/pricing` → `pricing`. */
export function marketingSeedTitle(path: MarketingSeedPath): string {
  return path;
}

export async function marketingOwnerSub(): Promise<string | null> {
  if (devMockMemory()) return DEV_MOCK_SUB;
  if (!databaseConfigured()) return null;
  const rows = await query<{ owner_sub: string | null }>("SELECT owner_sub FROM sites WHERE id = $1", [MARKETING_SITE_ID]);
  return rows[0]?.owner_sub ?? null;
}

export async function isMarketingOwner(sub: string | null | undefined): Promise<boolean> {
  if (!sub) return false;
  return (await marketingOwnerSub()) === sub;
}

async function publishedPaths(): Promise<Set<string>> {
  if (memorySitePagesEnabled()) return memorySitePagePaths(MARKETING_SITE_ID);
  if (!databaseConfigured()) return new Set();
  const rows = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1", [MARKETING_SITE_ID]);
  return new Set(rows.map((row) => row.path));
}

async function publishedFileId(path: string): Promise<string | null> {
  if (memorySitePagesEnabled()) {
    return listMemorySitePages(MARKETING_SITE_ID).find((row) => row.path === path)?.fileId ?? null;
  }
  if (!databaseConfigured()) return null;
  const rows = await query<{ file_id: string }>("SELECT file_id FROM site_pages WHERE site_id = $1 AND path = $2 LIMIT 1", [
    MARKETING_SITE_ID,
    path,
  ]);
  return rows[0]?.file_id ?? null;
}

async function recordPublished(fileId: string, path: string, revisionId: string): Promise<void> {
  if (memorySitePagesEnabled()) {
    recordMemorySitePage(MARKETING_SITE_ID, { fileId, path, revisionId, provider: GOOGLE_PROVIDER });
    return;
  }
  if (!databaseConfigured()) return;
  await recordSitePage(MARKETING_SITE_ID, { fileId, path, revisionId, provider: GOOGLE_PROVIDER });
}

export async function marketingSeedStatus(sub: string | null): Promise<MarketingSeedStatus> {
  const owner = await isMarketingOwner(sub);
  const folderId = owner ? await boundRootFolderId(MARKETING_SITE_ID) : null;
  const published = owner ? await publishedPaths() : new Set<string>();
  const seeded = MARKETING_SEED_PATHS.filter((path) => published.has(path));
  const missing = MARKETING_SEED_PATHS.filter((path) => !published.has(path));
  return { siteId: MARKETING_SITE_ID, owner, bound: Boolean(folderId), folderId, missing, seeded };
}

async function existingDocForPath(ctx: ServiceContext, folderId: string, path: MarketingSeedPath): Promise<string | null> {
  const token = ctx.source.accessToken;
  if (!token) return null;
  const files = await providerFor(ctx).listPages(token, [folderId]);
  const match = files.find((file) => (file.path || slugify(file.title)) === path);
  return match?.fileId ?? null;
}

async function commitOrThrow(ctx: ServiceContext, fileId: string, revisionId: string, ops: Parameters<typeof commit>[3]): Promise<string> {
  if (ops.length === 0) return revisionId;
  const committed = await commit(ctx, fileId, revisionId, ops);
  if (!committed.ok) throw new MarketingSeedError(committed.error, committed.status);
  return committed.page.revisionId;
}

async function writeSeedContent(ctx: ServiceContext, fileId: string, path: MarketingSeedPath): Promise<string> {
  await adoptPage(ctx, fileId);
  let payload = await getPage(ctx, fileId);
  if (!payload) throw new ServiceError("not_found", "Page not found");
  const target = marketingPages().find((page) => page.path === path);
  if (!target) throw new ServiceError("invalid", `No marketing page for ${path}`);
  if (pageHasSeedContent(payload.page, target)) return payload.page.revisionId;

  // Live commit assigns section ids from named ranges after the write, so add
  // sections first, re-read, then insert nodes into the ids the Doc actually has.
  const clear = payload.page.sections.flatMap((section) => [...section.children].reverse().map((child) => ({ op: "removeNode" as const, nodeId: child.id })));
  let revisionId = await commitOrThrow(ctx, fileId, payload.page.revisionId, clear);
  payload = (await getPage(ctx, fileId))!;
  const sectionOps = target.sections.slice(1).map((section, offset) => ({ op: "insertSection" as const, index: offset + 1, id: section.id }));
  revisionId = await commitOrThrow(ctx, fileId, payload.page.revisionId, sectionOps);
  payload = (await getPage(ctx, fileId))!;
  if (payload.page.sections.length < target.sections.length) {
    throw new MarketingSeedError("Could not create every section in the marketing Doc.", 502);
  }
  // Fill one section at a time, and fall back to one node if named ranges drift.
  for (let index = 0; index < target.sections.length; index += 1) {
    await adoptPage(ctx, fileId);
    payload = (await getPage(ctx, fileId))!;
    const sectionId = payload.page.sections[index]?.id;
    if (!sectionId) throw new MarketingSeedError("Could not find a marketing Doc section.", 502);
    const children = target.sections[index]!.children;
    const fill = children.map((node, at) =>
      node.kind === "prose"
        ? { op: "insertProse" as const, sectionId, index: at, node: structuredClone(node) }
        : { op: "insertBlock" as const, sectionId, index: at, block: structuredClone(node) },
    );
    try {
      revisionId = await commitOrThrow(ctx, fileId, payload.page.revisionId, fill);
    } catch (error) {
      // Named ranges can drift mid-commit; finish the section one node at a time.
      for (let at = 0; at < children.length; at += 1) {
        await adoptPage(ctx, fileId);
        payload = (await getPage(ctx, fileId))!;
        if ((payload.page.sections[index]?.children.length ?? 0) > at) continue;
        const liveSectionId = payload.page.sections[index]?.id ?? sectionId;
        const node = children[at]!;
        const op =
          node.kind === "prose"
            ? { op: "insertProse" as const, sectionId: liveSectionId, index: at, node: structuredClone(node) }
            : { op: "insertBlock" as const, sectionId: liveSectionId, index: at, block: structuredClone(node) };
        try {
          revisionId = await commitOrThrow(ctx, fileId, payload.page.revisionId, [op]);
        } catch (inner) {
          throw inner instanceof Error ? inner : error;
        }
      }
    }
  }
  return revisionId;
}

async function publishSeeded(ctx: ServiceContext, fileId: string, path: MarketingSeedPath, revisionId: string): Promise<void> {
  const outcome = await publish(ctx, fileId, { public: true, revisionId });
  if (outcome.audit.outcome === "ok") {
    await recordPublished(fileId, path, outcome.audit.resultRevisionId);
    return;
  }
  // Mock and instances without R2 still record the row so All pages and the
  // deploy guard see Drive-backed paths. A live publish is retried by the owner.
  if (outcome.audit.errorCode === "public:not_configured" || outcome.audit.errorCode === "preview") {
    await recordPublished(fileId, path, revisionId);
    return;
  }
  throw new MarketingSeedError(outcome.response.warning ?? "Could not publish the seeded page.", 502);
}

/**
 * Seeds missing marketing paths. Idempotent per path: a retry after a partial
 * failure reuses a Doc already in the bound folder and never creates a second
 * Doc for a path that already has a `site_pages` row.
 */
export async function seedMarketingPages(ctx: ServiceContext): Promise<MarketingSeedResult> {
  const sub = ctx.actor.sub;
  if (!sub) throw new MarketingSeedError("Sign in with Google first.", 401);
  if (!(await isMarketingOwner(sub))) throw new MarketingSeedError("Not found.", 404);
  if (!ctx.source.accessToken) throw new MarketingSeedError("Sign in with Google first.", 401);

  const folderId = await boundRootFolderId(MARKETING_SITE_ID);
  if (!folderId) {
    throw new MarketingSeedError("Bind a Google Drive folder for pagefirst.io (marketing) before seeding.", 409);
  }

  const scoped: ServiceContext = { ...ctx, siteId: MARKETING_SITE_ID };
  const created: MarketingSeedPage[] = [];
  const skipped: MarketingSeedPage[] = [];

  for (const page of marketingPages()) {
    const path = page.path as MarketingSeedPath;
    if (!MARKETING_SEED_PATHS.includes(path)) continue;

    const already = await publishedFileId(path);
    if (already) {
      skipped.push({ path, fileId: already, created: false });
      continue;
    }

    let fileId = await existingDocForPath(scoped, folderId, path);
    let made = false;
    if (!fileId) {
      const payload = await createPage(scoped, marketingSeedTitle(path));
      fileId = payload.page.fileId;
      made = true;
    }

    const revisionId = await writeSeedContent(scoped, fileId, path);
    await publishSeeded(scoped, fileId, path, revisionId);
    created.push({ path, fileId, created: made });
  }

  const published = await publishedPaths();
  return {
    siteId: MARKETING_SITE_ID,
    created,
    skipped,
    missing: MARKETING_SEED_PATHS.filter((path) => !published.has(path)),
  };
}

/** Paths that already have a Drive-backed `site_pages` row for the marketing site. */
export async function marketingPublishedPaths(): Promise<Set<string>> {
  return publishedPaths();
}
