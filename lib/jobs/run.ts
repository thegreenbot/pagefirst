import { accessTokenFor } from "@/lib/auth/server-sessions";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { applyOps } from "@/lib/page/ops";
import { isSafeId } from "@/lib/page/types";
import { validateCommitRequest } from "@/lib/page/validate";
import { recordAudit } from "@/lib/audit";
import { commit, getPage, importAndPublish, importPage, isConflictPolicy, publish, ServiceError, type ImportResult, type ServiceContext } from "@/lib/service";
import { deliverDue } from "./webhook";
import { authorizeJob } from "./authorize";
import { cancelJobById, claimItems, finishItem, readJobById, releaseItem, settleJob, type ItemStatus, type JobItem, type JobRow } from "./store";

/**
 * Runs a job's items as the credential's owner, within the owner's Google
 * quota: a few items at a time, each through the same service functions as
 * the interactive API. A finished item is never run again; a transient quota
 * error puts the item back for a later pass instead of failing it (#40).
 */

const CONCURRENCY = 2;
const MAX_ATTEMPTS = 3;

type Outcome = { status: Exclude<ItemStatus, "pending" | "running">; code?: string; message?: string; result?: unknown } | { retry: true };

function contextFor(job: JobRow, item: JobItem, googleToken: string): ServiceContext {
  return {
    actor: { sub: job.sub, client: "api" },
    source: { provider: GOOGLE_PROVIDER, accessToken: googleToken, ...(job.siteFolders ? { folderIds: job.siteFolders } : {}) },
    requestId: `${job.id}:${item.idx}`,
    scopes: new Set(job.scopes),

    ...(job.siteId ? { siteId: job.siteId } : {}),
  };
}

function fromError(error: unknown, item: JobItem): Outcome {
  if (error instanceof ServiceError) {
    if ((error.code === "upstream_quota" || error.code === "rate_limited") && item.attempts < MAX_ATTEMPTS) return { retry: true };
    const status = error.code === "conflict" ? "conflict" : "error";
    return { status, code: error.code === "conflict" ? "revision_conflict" : error.code, message: error.message };
  }
  return { status: "error", code: "upstream_error", message: "The item could not be processed." };
}

/** How many changes an item's stored result keeps; the rest are counted. */
const RESULT_CHANGES = 200;

function importSummary(result: ImportResult) {
  const kinds: Record<string, number> = {};
  for (const change of result.changes) kinds[change.kind] = (kinds[change.kind] ?? 0) + 1;
  return {
    // The Doc's revision as reviewed: what an approved run pins.
    revisionId: result.reviewedRevisionId,
    importId: result.importId,
    fromRevisionId: result.fromRevisionId,
    toRevisionId: result.toRevisionId,
    firstImport: result.firstImport,
    docAuthor: result.docAuthor,
    changeCount: result.changes.length,
    changeKinds: kinds,
    changes: result.changes.slice(0, RESULT_CHANGES),
    changesTruncated: result.changes.length > RESULT_CHANGES,
    conflicts: result.conflicts.map((c) => ({ unit: c.unit, nodeId: c.nodeId ?? null, kept: c.kept })),
    adopted: result.adopt.adopted,
    suggestions: result.opaque.suggestions,
  };
}

/**
 * One page of an `import` or `import_and_publish` job (#42). A dry run reports
 * and writes nothing. An approved run passes the reviewed `revisionId` back as
 * `item.revisionId`; a Doc that moved since is skipped as `revision_moved`.
 */
export async function runImportItem(job: JobRow, item: JobItem, ctx: ServiceContext): Promise<Outcome> {
  const askedPolicy = item.params.policy ?? job.policy.policy;
  const policy = isConflictPolicy(askedPolicy) ? askedPolicy : "doc-wins";
  const expectRevisionId = typeof item.params.revisionId === "string" && item.params.revisionId ? item.params.revisionId : undefined;
  const audit = (event: "page.import" | "page.publish", imported: ImportResult, outcome: "ok" | "error", errorCode: string | null, extra: { resultRevisionId?: string; pagePath?: string | null } = {}) =>
    recordAudit({
      event,
      outcome,
      errorCode,
      requestId: ctx.requestId,
      actorSub: ctx.actor.sub,
      actorKey: `job:${job.id}`,
      client: "api",
      fileId: item.fileId,
      baseRevisionId: imported.fromRevisionId,
      resultRevisionId: extra.resultRevisionId ?? imported.toRevisionId,
      pagePath: extra.pagePath ?? null,
      importId: imported.importId,
      docAuthor: imported.docAuthor,
      changeCount: imported.changes.length,
      jobId: job.id,
    });
  try {
    if (job.kind === "import_and_publish" && !job.dryRun) {
      const done = await importAndPublish(ctx, item.fileId, { policy, expectRevisionId, public: item.params.public !== false, allowSuggestions: item.params.allowSuggestions === true });
      const result = { ...importSummary(done.import), ...(done.publish ? { published: { url: done.publish.response.url ?? null, previewPath: done.publish.response.previewPath, unchanged: done.publish.response.unchanged === true } } : {}) };
      await audit("page.import", done.import, "ok", null);
      if (!done.publish) return { status: "conflict", code: "import_conflicts", message: "A conflict needs a person to settle it; nothing was published.", result };
      await audit("page.publish", done.import, done.publish.audit.outcome === "ok" ? "ok" : "error", done.publish.audit.errorCode, { resultRevisionId: done.publish.audit.resultRevisionId, pagePath: done.publish.audit.pagePath });
      const refused = publishRefusal(done.publish.audit, done.publish.response.warning);
      if (refused) return { ...refused, result };
      return { status: "ok", result };
    }
    const imported = await importPage(ctx, item.fileId, { policy, dryRun: job.dryRun, expectRevisionId });
    await audit("page.import", imported, "ok", job.dryRun ? "dry_run" : null);
    const result = importSummary(imported);
    if (imported.needsReview) return { status: "conflict", code: "import_conflicts", message: `${imported.conflicts.length} conflict${imported.conflicts.length === 1 ? "" : "s"} need a decision; the page was held back.`, result };
    return { status: "ok", result };
  } catch (error) {
    if (error instanceof ServiceError && error.code === "conflict") {
      return { status: "skipped", code: "revision_moved", message: "The Doc changed after it was reviewed; run a new dry run." };
    }
    if (error instanceof ServiceError && error.code === "suggestions_pending") {
      return { status: "conflict", code: "suggestions_pending", message: error.message };
    }
    throw error;
  }
}

/**
 * A publish that was denied or failed (plan limit, signed out, storage error) is a failed item,
 * not an "ok" one: the service reports those in the audit outcome instead of throwing.
 */
export function publishRefusal(audit: { outcome: "ok" | "denied" | "error"; errorCode: string | null }, warning?: string): { status: "error"; code: string; message: string } | null {
  if (audit.outcome === "ok") return null;
  const raw = audit.errorCode ?? "publish_failed";
  const code = raw.startsWith("public:plan_limit") ? "plan_limit" : raw.replace(/^public:/, "");
  return { status: "error", code, message: warning ?? "The page was not published." };
}

export async function runItem(job: JobRow, item: JobItem, googleToken: string): Promise<Outcome> {
  const ctx = contextFor(job, item, googleToken);
  if (!isSafeId(item.fileId)) return { status: "error", code: "invalid", message: "Invalid page id." };
  try {
    if (job.kind === "import" || job.kind === "import_and_publish") return await runImportItem(job, item, ctx);
    if (job.kind === "commit") {
      const parsed = validateCommitRequest({ baseRevisionId: item.params.baseRevisionId, ops: item.params.ops });
      if (!parsed.ok) return { status: "error", code: "invalid", message: `${parsed.path}: ${parsed.error}` };
      if (job.dryRun) {
        const payload = await getPage(ctx, item.fileId);
        if (!payload) return { status: "error", code: "not_found", message: "Page not found." };
        if (payload.page.revisionId !== parsed.value.baseRevisionId) {
          return { status: "conflict", code: "revision_conflict", message: "The page changed since that revision.", result: { revisionId: payload.page.revisionId } };
        }
        applyOps(payload.page, parsed.value.ops);
        return { status: "ok", result: { dryRun: true, revisionId: payload.page.revisionId } };
      }
      const result = await commit(ctx, item.fileId, parsed.value.baseRevisionId, parsed.value.ops);
      if (!result.ok) {
        if ((result.code === "upstream_quota" || result.status === 429) && item.attempts < MAX_ATTEMPTS) return { retry: true };
        return result.status === 409
          ? { status: "conflict", code: "revision_conflict", message: result.error, result: result.page ? { revisionId: result.page.revisionId } : undefined }
          : { status: "error", code: result.code ?? "upstream_error", message: result.error };
      }
      return { status: "ok", result: { revisionId: result.page.revisionId } };
    }
    // publish
    // `latest` publishes whatever the page is now (a site-wide republish); otherwise the revision is pinned.
    const latest = item.params.latest === true;
    const revisionId = typeof item.params.revisionId === "string" ? item.params.revisionId : undefined;
    if (!revisionId && !latest) return { status: "error", code: "invalid", message: "revisionId is required: publish a pinned revision." };
    if (job.dryRun) {
      const payload = await getPage(ctx, item.fileId);
      if (!payload) return { status: "error", code: "not_found", message: "Page not found." };
      if (revisionId && payload.page.revisionId !== revisionId) {
        return { status: "conflict", code: "revision_conflict", message: "The page changed since that revision.", result: { revisionId: payload.page.revisionId } };
      }
      return { status: "ok", result: { dryRun: true, revisionId: payload.page.revisionId } };
    }
    const { response, audit } = await publish(ctx, item.fileId, { ...(revisionId ? { revisionId } : {}), public: item.params.public === true });
    const refused = publishRefusal(audit, response.warning);
    if (refused) return refused;
    return { status: "ok", result: { revisionId: audit.resultRevisionId, previewPath: response.previewPath, url: response.url, ...(response.unchanged ? { unchanged: true } : {}) } };
  } catch (error) {
    return fromError(error, item);
  }
}

/**
 * Works on a job for up to `budgetMs`, then returns so a serverless function
 * can end. Call it again (poll, cron, a restarted process) to continue.
 */
export async function advanceJob(jobId: string, budgetMs = 20_000): Promise<{ done: boolean }> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const job = await readJobById(jobId);
    if (!job || job.status === "done" || job.status === "cancelled") return { done: true };
    if (job.cancelRequested) return { done: (await settleJob(jobId)) !== null };
    if (Date.now() >= deadline) return { done: false };
    // Every batch runs as whoever is still allowed to: a revoked key or grant, or a removed member, ends the job.
    const allowed = await authorizeJob(job);
    if (!allowed.ok) {
      await recordAudit({ event: "job.cancelled", outcome: "denied", errorCode: allowed.code, requestId: job.id, actorSub: job.sub, actorKey: `job:${job.id}`, client: "api", jobId: job.id }).catch(() => undefined);
      await cancelJobById(job.id);
      return { done: true };
    }
    const items = await claimItems(jobId, CONCURRENCY);
    if (items.length === 0) {
      const settled = await settleJob(jobId);
      // Items still running elsewhere: nothing for this pass to take.
      return { done: settled !== null };
    }
    const googleToken = await accessTokenFor(job.sub);
    let paused = false;
    await Promise.all(
      items.map(async (item) => {
        const outcome = googleToken
          ? await runItem(job, item, googleToken)
          : ({ status: "error", code: "unauthenticated", message: "The owner needs to sign in to Pagefirst again to reconnect Google." } as const);
        if ("retry" in outcome) {
          await releaseItem(jobId, item.idx);
          paused = true;
          return;
        }
        const { status, ...detail } = outcome;
        await finishItem(jobId, item.idx, status, detail);
      }),
    );
    // A quota hit means stop for now; the next pass resumes after the pacing window.
    if (paused) return { done: false };
  }
}

/** Advances a job, then sends any completion webhooks that are due (this job's, or an earlier one's retry). */
export async function advanceAndNotify(jobId: string): Promise<void> {
  await advanceJob(jobId).catch(() => undefined);
  await deliverDue(3).catch(() => undefined);
}
