import { isProviderFileId, isProviderFolderId } from "@/lib/content/ids";
import type { AdoptResult, FolderInfo } from "@/lib/content/provider";
import { mediaOwnerKey } from "@/lib/media";
import { databaseConfigured } from "@/lib/db/client";
import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { sampleModeEnabled } from "@/lib/dev/sample-mode";
import { annotateChanged, changedInDoc } from "./changes";
import { annotateSheetChanged, hydratePageDataTables } from "./data-tables";
import { snapshotPage } from "./snapshots";
import { redact } from "@/lib/log";
import { aboutFixture, blankPage } from "@/lib/page/fixture";
import { applyOps } from "@/lib/page/ops";
import {
  pageTitle,
  type ChangedInDoc,
  type CommitResult,
  type Library,
  type Op,
  type Page,
  type PagePayload,
  type PageSummary,
} from "@/lib/page/types";
import { cacheContentImages } from "@/lib/publish/doc-images";
import { requireScope, ServiceError, type ServiceContext } from "./context";
import { contentToken, providerFor } from "./provider";
import { messageOf, toServiceError } from "./upstream";
import { boundRootFolderId } from "@/lib/site/root-folder";
import { siteForOwner } from "@/lib/site/theme-config";

const sampleHolder = globalThis as typeof globalThis & {
  __pageFirstSamplePages?: Map<string, Page>;
  __pageFirstSampleReady?: boolean;
};

const samplePages: Map<string, Page> =
  sampleHolder.__pageFirstSamplePages ?? new Map<string, Page>();
sampleHolder.__pageFirstSamplePages = samplePages;

function ensureSample(): void {
  if (sampleHolder.__pageFirstSampleReady) return;
  const about = aboutFixture();
  const notes = blankPage("Notes");
  samplePages.set(about.fileId, about);
  samplePages.set(notes.fileId, notes);
  sampleHolder.__pageFirstSampleReady = true;
}

/** Test hook: forget every sample page. */
export function resetSamplePages(): void {
  samplePages.clear();
  sampleHolder.__pageFirstSampleReady = false;
}

function toSummary(page: Page): PageSummary {
  return { fileId: page.fileId, path: page.path, title: pageTitle(page), revisionId: page.revisionId };
}

export function isSample(ctx: ServiceContext): boolean {
  return sampleModeEnabled() && !ctx.source.accessToken;
}

/**
 * Enforces a key's site-folder allow-list. Fails closed: with an allow-list
 * and no way to look up a file's folder, the call is refused. Sample pages
 * are not in any folder, so a restricted credential cannot reach them.
 */
export async function requireFolder(ctx: ServiceContext, fileId: string): Promise<void> {
  const { accessToken: token, folderIds, provider } = ctx.source;
  if (!folderIds) return;
  const parentsOf = providerFor(ctx).parentsOf;
  if (!token || !parentsOf) throw new ServiceError("forbidden", "This credential is limited to certain site folders.");
  let parents: string[];
  try {
    parents = await parentsOf(token, fileId);
  } catch (err) {
    throw toServiceError(err, "Could not check the page's folder.", (text) => redact(text, token));
  }
  if (!parents.some((id) => isProviderFolderId(provider, id) && folderIds.includes(id))) {
    // Same answer as a missing page, so a key cannot probe what exists outside its folders.
    throw new ServiceError("not_found", "Page not found");
  }
}

function annotateMockChanged(pages: PageSummary[], fallbackPaths?: ReadonlyMap<string, string>): PageSummary[] {
  if (!devMockEnabled()) {
    if (!fallbackPaths?.size) return pages;
    return pages.map((page) => {
      const path = fallbackPaths.get(page.fileId) ?? page.path;
      return path === page.path ? page : { ...page, path };
    });
  }
  const mock = devMockDocs();
  return pages.map((page) => {
    const path = mock.resolvedPath(page.fileId) ?? fallbackPaths?.get(page.fileId) ?? page.path;
    const changed = mock.driftOf(page.fileId) ? true : undefined;
    return { ...page, path, ...(changed ? { changed } : {}) };
  });
}

export async function listPages(
  ctx: ServiceContext,
  options: { changed?: boolean; fallbackPaths?: ReadonlyMap<string, string> } = {},
): Promise<Library> {
  requireScope(ctx, "pages:read");
  if (isSample(ctx)) {
    ensureSample();
    return { sample: true, pages: [...samplePages.values()].map(toSummary) };
  }
  const token = contentToken(ctx);
  try {
    const folderIds = ctx.source.folderIds?.filter((id) => isProviderFolderId(ctx.source.provider, id));
    const summaries = await providerFor(ctx).listPages(token, folderIds);
    // Compared with the stored snapshots: one query, no Docs call per page (#30).
    // Dev-mock without Postgres uses the seed/panel snapshot marks (#264).
    const annotated = databaseConfigured()
      ? await annotateChanged(summaries, ctx.source.provider, options.fallbackPaths)
      : annotateMockChanged(summaries, options.fallbackPaths);
    const withSheets = await annotateSheetChanged(annotated, ctx.source.provider).catch(() => annotated);
    return { sample: false, pages: options.changed ? withSheets.filter((page) => page.changed === true) : withSheets };
  } catch (err) {
    throw toServiceError(err, "Could not list pages.", (text) => redact(text, token));
  }
}

/** Null when the page does not exist or the caller cannot see it. */
export async function getPage(ctx: ServiceContext, fileId: string): Promise<PagePayload | null> {
  requireScope(ctx, "pages:read");
  if (!isProviderFileId(ctx.source.provider, fileId)) return null;
  if (isSample(ctx)) {
    ensureSample();
    const page = samplePages.get(fileId);
    return page ? { page, sample: true } : null;
  }
  const token = contentToken(ctx);
  try {
    await requireFolder(ctx, fileId);
    const provider = providerFor(ctx);
    const { page, pendingSuggestions, readMedia } = await provider.readPage(token, fileId);
    // Warm embedded images so /api/media can serve the editor (#245).
    await cacheContentImages(page, readMedia, ctx.actor.sub ? mediaOwnerKey(ctx.actor.sub) : "local").catch(() => undefined);
    // Metadata is best-effort and must not stop the page from opening.
    let drift: ChangedInDoc | null = null;
    if (databaseConfigured()) {
      drift = await changedInDoc(fileId, page.revisionId, () => provider.metadata?.(token, fileId)
        ?? Promise.resolve({ modifiedTime: null, modifiedBy: null }), ctx.source.provider).catch(() => null);
    } else if (devMockEnabled()) {
      const mock = devMockDocs().driftOf(fileId);
      if (mock) drift = mock;
    }
    let hydrated = { page, changedInSheet: false, allowed: true };
    try {
      hydrated = await hydratePageDataTables(ctx, page, { live: true });
    } catch {
      hydrated = { page, changedInSheet: false, allowed: true };
    }
    return {
      page: hydrated.page,
      sample: false,
      dataTablesAllowed: hydrated.allowed,
      ...(hydrated.changedInSheet ? { changedInSheet: true } : {}),
      ...(drift ? { changedInDoc: drift } : {}),
      ...(pendingSuggestions > 0 ? { pendingSuggestions } : {}),
    };
  } catch (err) {
    const typed = toServiceError(err, "Could not read the page.", (text) => redact(text, token));
    if (typed.code === "not_found") return null;
    throw typed;
  }
}

/** The bound Drive root of the site this create belongs to, if the site has one. */
async function boundFolderForCreate(ctx: ServiceContext): Promise<string | undefined> {
  const sub = ctx.actor.sub;
  if (!sub && !ctx.siteId) return undefined;
  try {
    const siteId = ctx.siteId ?? (sub ? await siteForOwner(sub) : undefined);
    if (!siteId) return undefined;
    return (await boundRootFolderId(siteId)) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function createPage(ctx: ServiceContext, title: string): Promise<PagePayload> {
  requireScope(ctx, "pages:commit");
  // A new Doc lands in the user's Drive root, outside any folder this credential may use.
  if (ctx.source.folderIds) throw new ServiceError("forbidden", "This credential is limited to certain site folders and cannot create pages.");
  if (isSample(ctx)) {
    ensureSample();
    const page = blankPage(title);
    samplePages.set(page.fileId, page);
    return { page, sample: true };
  }
  const token = contentToken(ctx);
  try {
    const { createPage: create } = providerFor(ctx);
    if (!create) throw new ServiceError("unsupported", "This content provider cannot create pages.");
    const folderId = await boundFolderForCreate(ctx);
    return { page: await create(token, title, folderId), sample: false };
  } catch (err) {
    throw toServiceError(err, "Could not create the page.", (text) => redact(text, token));
  }
}

function commitSample(fileId: string, baseRevisionId: string, ops: Op[]): CommitResult {
  ensureSample();
  const current = samplePages.get(fileId);
  if (!current) return fail("not_found", "Page not found");
  if (baseRevisionId !== current.revisionId) {
    return fail("conflict", "This doc changed. Reload to see it.", current);
  }
  try {
    const page = applyOps(structuredClone(current), ops);
    samplePages.set(fileId, page);
    return { ok: true, page, sample: true };
  } catch (err) {
    return fail("invalid", messageOf(err, "Commit failed"));
  }
}

function fail(code: ServiceError["code"], error: string, page?: Page): CommitResult {
  const typed = new ServiceError(code, error);
  return { ok: false, status: typed.status, code, error, ...(page ? { page } : {}) };
}

/**
 * Applies ops to a page. Failures come back as `{ ok: false, code, status }`;
 * a missing scope throws `forbidden` before anything is read.
 */
export async function commit(ctx: ServiceContext, fileId: string, baseRevisionId: string, ops: Op[]): Promise<CommitResult> {
  requireScope(ctx, "pages:commit");
  if (!isProviderFileId(ctx.source.provider, fileId)) return fail("not_found", "Page not found");
  if (isSample(ctx)) return commitSample(fileId, baseRevisionId, ops);
  const token = ctx.source.accessToken;
  if (!token) return fail("unauthenticated", "Not signed in");
  // Outside the try: a folder refusal keeps its own code instead of becoming a Google 502.
  try {
    await requireFolder(ctx, fileId);
  } catch (err) {
    if (err instanceof ServiceError) return fail(err.code, err.message);
    throw err;
  }
  try {
    const provider = providerFor(ctx);
    if (!provider.commitOps) return fail("unsupported", "This content provider cannot edit pages.");
    const page = await provider.commitOps(token, fileId, baseRevisionId, ops, { sub: ctx.actor.sub, requestId: ctx.requestId });
    await snapshotPage(ctx, provider, page, "commit");
    let hydratedPage = page;
    try {
      hydratedPage = (await hydratePageDataTables(ctx, page, { live: false })).page;
    } catch {
      hydratedPage = page;
    }
    return { ok: true, page: hydratedPage, sample: false };
  } catch (err) {
    const typed = toServiceError(err, "Commit failed", (text) => redact(text, token));
    if (typed.code === "conflict") return fail("conflict", typed.message, typed.page);
    // Upstream failures reach callers as 502 unless they are a quota or a known unsupported op.
    const code = typed.code === "unsupported" || typed.code === "upstream_quota" ? typed.code : "upstream_error";
    return {
      ok: false,
      status: code === "upstream_quota" ? 429 : typed.status === 501 ? 501 : 502,
      code,
      error: typed.message,
      ...(code === "upstream_quota" && typed.retryAfterSeconds ? { retryAfterSeconds: typed.retryAfterSeconds } : {}),
    };
  }
}


/**
 * Gives every node in the Doc a named range (#32). It writes only named ranges,
 * which change nothing a reader sees, and writes nothing when the Doc is already
 * tracked. A Doc write, so it needs the commit scope and the folder allow-list.
 */
export async function adoptPage(ctx: ServiceContext, fileId: string): Promise<AdoptResult> {
  requireScope(ctx, "pages:commit");
  if (!isProviderFileId(ctx.source.provider, fileId)) throw new ServiceError("invalid", "Invalid page id.");
  if (isSample(ctx)) {
    ensureSample();
    const page = samplePages.get(fileId);
    if (!page) throw new ServiceError("not_found", "Page not found");
    return { page, report: { adopted: 0, duplicated: [], orphans: [], reanchored: [] }, wrote: false };
  }
  const token = contentToken(ctx);
  try {
    await requireFolder(ctx, fileId);
    const { adoptPage: adopt } = providerFor(ctx);
    if (!adopt) throw new ServiceError("unsupported", "This content provider cannot adopt pages.");
    return await adopt(token, fileId);
  } catch (err) {
    throw toServiceError(err, "Could not adopt the page.", (text) => redact(text, token));
  }
}

/** Folder names and parents for the page tree, up to two levels above the pages (#410). */
export async function listPageFolders(ctx: ServiceContext, pages: readonly { folderId?: string }[]): Promise<Record<string, FolderInfo>> {
  requireScope(ctx, "pages:read");
  if (isSample(ctx)) return {};
  const ids = [...new Set(pages.flatMap((page) => (page.folderId ? [page.folderId] : [])))];
  if (ids.length < 2) return {};
  const names = providerFor(ctx).folderNames;
  if (!names) return {};
  const token = contentToken(ctx);
  try {
    const known = await names(token, ids);
    const parents = [...new Set(Object.values(known).flatMap((info) => (info.parent && !known[info.parent] ? [info.parent] : [])))];
    return parents.length ? { ...(await names(token, parents)), ...known } : known;
  } catch {
    return {};
  }
}

/** Moves a page into another Drive folder of the site (#410). */
export async function movePage(ctx: ServiceContext, fileId: string, folderId: string): Promise<void> {
  requireScope(ctx, "pages:commit");
  if (!isProviderFileId(ctx.source.provider, fileId) || !isProviderFolderId(ctx.source.provider, folderId)) throw new ServiceError("invalid", "Invalid page or folder.");
  if (ctx.source.folderIds && !ctx.source.folderIds.includes(folderId)) throw new ServiceError("forbidden", "This credential cannot use that folder.");
  if (isSample(ctx)) throw new ServiceError("unsupported", "Sample pages cannot be moved.");
  const move = providerFor(ctx).movePage;
  if (!move) throw new ServiceError("unsupported", "This content source cannot move pages.");
  const token = contentToken(ctx);
  try {
    await requireFolder(ctx, fileId);
    await move(token, fileId, folderId);
  } catch (err) {
    throw toServiceError(err, "Could not move the page.", (text) => redact(text, token));
  }
}
