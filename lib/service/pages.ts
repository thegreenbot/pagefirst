import { mediaOwnerKey } from "@/lib/media";
import { databaseConfigured } from "@/lib/db/client";
import { devMockDocs } from "@/lib/dev/docs";
import { mockMediaBase, withSimulatedTempShare } from "@/lib/dev/media";
import { devMockEnabled } from "@/lib/dev/mode";
import { countSuggestions } from "@/lib/google/suggestions";
import { planAdopt, type AdoptReport } from "@/lib/google/adopt";
import { annotateChanged, changedInDoc } from "./changes";
import { snapshotPage } from "./snapshots";
import { commitOpsLive } from "@/lib/google/live";
import { googleConfigured } from "@/lib/google/config";
import { redact } from "@/lib/log";
import { aboutFixture, blankPage } from "@/lib/page/fixture";
import { applyOps } from "@/lib/page/ops";
import { parseDocument } from "@/lib/page/parse";
import {
  isSafeId,
  pageTitle,
  type ChangedInDoc,
  type CommitResult,
  type Library,
  type Op,
  type Page,
  type PagePayload,
  type PageSummary,
} from "@/lib/page/types";
import { cacheDocImages } from "@/lib/publish/doc-images";
import { messageOf, realGoogle, toServiceError } from "./google";
import { quotaSubject, withGoogleQuota } from "./quota";
import { requireScope, ServiceError, type GoogleClient, type ServiceContext } from "./context";

const sampleHolder = globalThis as typeof globalThis & {
  __pageFirstSamplePages?: Map<string, Page>;
  __pageFirstSampleReady?: boolean;
  __pageFirstSampleEdits?: Map<string, string>;
};

const samplePages: Map<string, Page> =
  sampleHolder.__pageFirstSamplePages ?? new Map<string, Page>();
sampleHolder.__pageFirstSamplePages = samplePages;
const sampleEdits = sampleHolder.__pageFirstSampleEdits ??= new Map<string, string>();

function ensureSample(): void {
  if (sampleHolder.__pageFirstSampleReady) return;
  const about = aboutFixture();
  const notes = blankPage("Notes");
  samplePages.set(about.fileId, about);
  samplePages.set(notes.fileId, notes);
  sampleEdits.set(about.fileId, new Date().toISOString());
  sampleEdits.set(notes.fileId, new Date(Date.now() - 86_400_000).toISOString());
  sampleHolder.__pageFirstSampleReady = true;
}

/** Test hook: forget every sample page. */
export function resetSamplePages(): void {
  samplePages.clear();
  sampleEdits.clear();
  sampleHolder.__pageFirstSampleReady = false;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "page";
}

function toSummary(page: Page): PageSummary {
  return { fileId: page.fileId, path: page.path, title: pageTitle(page), revisionId: page.revisionId, modifiedTime: sampleEdits.get(page.fileId) };
}

/**
 * Sample mode: no Google configured, or nobody signed in.
 * Dev-mock leaves it only once the mock client and its token are both attached (#263).
 */
export function isSample(ctx: ServiceContext): boolean {
  if (devMockEnabled() && ctx.google && ctx.googleToken) return false;
  return !googleConfigured() || !ctx.googleToken;
}

export function googleFor(ctx: ServiceContext): GoogleClient {
  return ctx.google ?? withGoogleQuota(realGoogle, quotaSubject(ctx));
}

/**
 * Enforces a key's site-folder allow-list. Fails closed: with an allow-list
 * and no way to look up a file's folder, the call is refused. Sample pages
 * are not in any folder, so a restricted credential cannot reach them.
 */
export async function requireFolder(ctx: ServiceContext, fileId: string): Promise<void> {
  if (!ctx.siteFolders) return;
  const token = ctx.googleToken;
  const parentsOf = googleFor(ctx).parentsOf;
  if (!token || !parentsOf) throw new ServiceError("forbidden", "This credential is limited to certain site folders.");
  let parents: string[];
  try {
    parents = await parentsOf(token, fileId);
  } catch (err) {
    throw toServiceError(err, "Could not check the page's folder.", (text) => redact(text, token));
  }
  if (!parents.some((id) => ctx.siteFolders!.includes(id))) {
    // Same answer as a missing page, so a key cannot probe what exists outside its folders.
    throw new ServiceError("not_found", "Page not found");
  }
}

function liveToken(ctx: ServiceContext): string {
  if (!ctx.googleToken) throw new ServiceError("unauthenticated", "Not signed in");
  return ctx.googleToken;
}

function annotateMockChanged(pages: PageSummary[]): PageSummary[] {
  if (!devMockEnabled()) return pages;
  const mock = devMockDocs();
  return pages.map((page) => (mock.driftOf(page.fileId) ? { ...page, changed: true } : page));
}

export async function listPages(ctx: ServiceContext, options: { changed?: boolean } = {}): Promise<Library> {
  requireScope(ctx, "pages:read");
  if (isSample(ctx)) {
    ensureSample();
    return { sample: true, pages: [...samplePages.values()].map(toSummary) };
  }
  const token = liveToken(ctx);
  try {
    const files = await googleFor(ctx).listDocuments(token, ctx.siteFolders);
    const summaries: PageSummary[] = files.map((file) => ({ fileId: file.id, path: slugify(file.name), title: file.name, revisionId: "", ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}) }));
    // Compared with the stored snapshots: one query, no Docs call per page (#30).
    // Dev-mock without Postgres uses the seed/panel snapshot marks (#264).
    const annotated = databaseConfigured() ? await annotateChanged(summaries) : annotateMockChanged(summaries);
    return { sample: false, pages: options.changed ? annotated.filter((page) => page.changed === true) : annotated };
  } catch (err) {
    throw toServiceError(err, "Could not list pages.", (text) => redact(text, token));
  }
}

/** Null when the page does not exist or the caller cannot see it. */
export async function getPage(ctx: ServiceContext, fileId: string): Promise<PagePayload | null> {
  requireScope(ctx, "pages:read");
  if (!isSafeId(fileId)) return null;
  if (isSample(ctx)) {
    ensureSample();
    const page = samplePages.get(fileId);
    return page ? { page, sample: true } : null;
  }
  const token = liveToken(ctx);
  try {
    await requireFolder(ctx, fileId);
    const google = googleFor(ctx);
    const doc = await google.fetchDocument(token, fileId);
    const page = parseDocument(doc, slugify(doc.title ?? ""));
    // Cache Doc-pasted image bytes under their inline object ids so /api/media can serve the editor (#245).
    await cacheDocImages(page, token, async () => doc, ctx.actor.sub ? mediaOwnerKey(ctx.actor.sub) : "local").catch(() => undefined);
    // The "changed in the Doc" note is a convenience: a Doc opened through the Picker, or one this account
    // can only view, may not answer the Drive metadata call, and that must not stop the page from opening.
    let drift: ChangedInDoc | null = null;
    if (databaseConfigured()) {
      drift = await changedInDoc(fileId, page.revisionId, async () => {
        const meta = await google.driveMeta!(token, fileId);
        return { modifiedTime: meta.modifiedTime, modifiedBy: meta.lastModifiedBy?.email ?? meta.lastModifiedBy?.name ?? null };
      }).catch(() => null);
    } else if (devMockEnabled()) {
      const mock = devMockDocs().driftOf(fileId);
      if (mock) drift = mock;
    }
    const suggestions = countSuggestions(doc);
    return { page, sample: false, ...(drift ? { changedInDoc: drift } : {}), ...(suggestions > 0 ? { pendingSuggestions: suggestions } : {}) };
  } catch (err) {
    const typed = toServiceError(err, "Could not read the page.", (text) => redact(text, token));
    if (typed.code === "not_found") return null;
    throw typed;
  }
}

export async function createPage(ctx: ServiceContext, title: string): Promise<PagePayload> {
  requireScope(ctx, "pages:commit");
  // A new Doc lands in the user's Drive root, outside any folder this credential may use.
  if (ctx.siteFolders) throw new ServiceError("forbidden", "This credential is limited to certain site folders and cannot create pages.");
  if (isSample(ctx)) {
    ensureSample();
    const page = blankPage(title);
    samplePages.set(page.fileId, page);
    sampleEdits.set(page.fileId, new Date().toISOString());
    return { page, sample: true };
  }
  const token = liveToken(ctx);
  try {
    const doc = await googleFor(ctx).createDocument(token, title);
    return { page: parseDocument(doc, slugify(doc.title || title)), sample: false };
  } catch (err) {
    throw toServiceError(err, "Could not create the page.", (text) => redact(text, token));
  }
}

function commitSample(fileId: string, baseRevisionId: string, ops: Op[]): CommitResult {
  if (!isSafeId(fileId)) return fail("not_found", "Page not found");
  ensureSample();
  const current = samplePages.get(fileId);
  if (!current) return fail("not_found", "Page not found");
  if (baseRevisionId !== current.revisionId) {
    return fail("conflict", "This doc changed. Reload to see it.", current);
  }
  try {
    const page = applyOps(structuredClone(current), ops);
    samplePages.set(fileId, page);
    sampleEdits.set(fileId, new Date().toISOString());
    return { ok: true, page, sample: true };
  } catch (err) {
    return fail("invalid", messageOf(err, "Commit failed"));
  }
}

function fail(code: ServiceError["code"], error: string, page?: Page): CommitResult {
  const typed = new ServiceError(code, error);
  return { ok: false, status: typed.status, code, error, ...(page ? { page } : {}) };
}

async function commitLive(ctx: ServiceContext, token: string, fileId: string, baseRevisionId: string, ops: Op[]): Promise<CommitResult> {
  const google = googleFor(ctx);
  const doc = await google.fetchDocument(token, fileId);
  if (doc.revisionId && doc.revisionId !== baseRevisionId) {
    return fail("conflict", "This doc changed. Reload to see it.", parseDocument(doc, slugify(doc.title ?? "")));
  }

  const mock = devMockEnabled();
  await commitOpsLive(google, token, fileId, doc, ops, {
    mediaBase: process.env.APP_URL?.trim() || (mock ? mockMediaBase() : undefined),
    // Dev-mock simulates the #20 temp share path; live Drive shares stay in lib/google/temp-share.ts.
    withTempShare: mock
      ? (driveFileId, run) => withSimulatedTempShare(driveFileId, run, { actorSub: ctx.actor.sub, requestId: ctx.requestId })
      : undefined,
  });
  let updated = await google.fetchDocument(token, fileId);
  // Content typed in Docs has no id yet; track it now so the snapshot below holds ids that last (#32).
  const adopt = planAdopt(updated);
  if (adopt.requests.length > 0) {
    await google.batchUpdate(token, fileId, adopt.requests);
    updated = await google.fetchDocument(token, fileId);
  }
  const page = parseDocument(updated, slugify(updated.title ?? ""));
  // The next import diffs the Doc against this (#29).
  await snapshotPage(ctx, google, page, "commit");
  return { ok: true, page, sample: false };
}

/**
 * Applies ops to a page. Failures come back as `{ ok: false, code, status }`;
 * a missing scope throws `forbidden` before anything is read.
 */
export async function commit(ctx: ServiceContext, fileId: string, baseRevisionId: string, ops: Op[]): Promise<CommitResult> {
  requireScope(ctx, "pages:commit");
  if (isSample(ctx)) return commitSample(fileId, baseRevisionId, ops);
  const token = ctx.googleToken;
  if (!token) return fail("unauthenticated", "Not signed in");
  // Outside the try: a folder refusal keeps its own code instead of becoming a Google 502.
  try {
    await requireFolder(ctx, fileId);
  } catch (err) {
    if (err instanceof ServiceError) return fail(err.code, err.message);
    throw err;
  }
  try {
    return await commitLive(ctx, token, fileId, baseRevisionId, ops);
  } catch (err) {
    const typed = toServiceError(err, "Commit failed", (text) => redact(text, token));
    // Google failures reach callers as 502 unless they are a quota or a known unsupported op.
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


export type AdoptResult = { page: Page; report: AdoptReport; wrote: boolean };

/**
 * Gives every node in the Doc a named range (#32). It writes only named ranges,
 * which change nothing a reader sees, and writes nothing when the Doc is already
 * tracked. A Doc write, so it needs the commit scope and the folder allow-list.
 */
export async function adoptPage(ctx: ServiceContext, fileId: string): Promise<AdoptResult> {
  requireScope(ctx, "pages:commit");
  if (!isSafeId(fileId)) throw new ServiceError("invalid", "Invalid page id.");
  if (isSample(ctx)) {
    ensureSample();
    const page = samplePages.get(fileId);
    if (!page) throw new ServiceError("not_found", "Page not found");
    return { page, report: { adopted: 0, duplicated: [], orphans: [], reanchored: [] }, wrote: false };
  }
  const token = liveToken(ctx);
  try {
    await requireFolder(ctx, fileId);
    const google = googleFor(ctx);
    let doc = await google.fetchDocument(token, fileId);
    const plan = planAdopt(doc);
    if (plan.requests.length > 0) {
      await google.batchUpdate(token, fileId, plan.requests);
      doc = await google.fetchDocument(token, fileId);
    }
    return { page: parseDocument(doc, slugify(doc.title ?? "")), report: plan.report, wrote: plan.requests.length > 0 };
  } catch (err) {
    throw toServiceError(err, "Could not adopt the page.", (text) => redact(text, token));
  }
}
