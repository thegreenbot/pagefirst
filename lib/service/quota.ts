import { createHash } from "node:crypto";
import { rateLimit, type RateLimitVerdict } from "@/lib/ratelimit";
import type { GoogleClient } from "@/lib/google/content-provider";
import { ServiceError, type ServiceContext } from "./context";
import { upstreamStatus } from "./upstream";

/**
 * A per-user budget in front of every Google call, plus backoff with jitter
 * when Google still answers 429 (#39).
 *
 * Google's Docs API allows 60 write requests a minute per user and 600 per
 * project, and reads at 300 and 3000. We stay under the per-user figure so a
 * bulk caller's writes are delayed, not refused: a call waits for a free slot,
 * up to `maxWaitMs`. Past that the caller gets a typed `upstream_quota` error
 * with Retry-After and nothing has been sent to Google.
 *
 * Only 429 is retried for writes. A 5xx on a write may have been applied, and
 * repeating it is the caller's decision (commits carry a baseRevisionId, and
 * #38 adds idempotency keys). Reads retry 429 and 5xx.
 */

export type QuotaConfig = {
  writesPerMinute: number;
  readsPerMinute: number;
  /** Sheets API is 60 reads and 60 writes a minute per user (#318). */
  sheetsReadsPerMinute: number;
  sheetsWritesPerMinute: number;
  /** Longest a single call waits for a slot before giving up. */
  maxWaitMs: number;
  /** Retries after a Google 429 (and 5xx for reads). */
  retries: number;
  baseBackoffMs: number;
  limit: (key: string, perMinute: number) => Promise<RateLimitVerdict>;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
};

export const DEFAULT_QUOTA: QuotaConfig = {
  writesPerMinute: 50,
  readsPerMinute: 250,
  sheetsReadsPerMinute: 60,
  sheetsWritesPerMinute: 50,
  maxWaitMs: 20_000,
  retries: 3,
  baseBackoffMs: 500,
  limit: rateLimit,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
};

/** Who Google counts the call against: the account, or a hash of the token when the sub is unknown. */
export function quotaSubject(ctx: ServiceContext): string {
  if (ctx.actor.sub) return createHash("sha256").update(ctx.actor.sub).digest("hex").slice(0, 24);
  return createHash("sha256").update(ctx.source.accessToken ?? "none").digest("hex").slice(0, 24);
}

type QuotaKind = "read" | "write" | "sheets-read" | "sheets-write";

function perMinuteFor(kind: QuotaKind, config: QuotaConfig): number {
  if (kind === "write") return config.writesPerMinute;
  if (kind === "read") return config.readsPerMinute;
  if (kind === "sheets-write") return config.sheetsWritesPerMinute;
  return config.sheetsReadsPerMinute;
}

function isWriteKind(kind: QuotaKind): boolean {
  return kind === "write" || kind === "sheets-write";
}

async function acquire(kind: QuotaKind, subject: string, config: QuotaConfig): Promise<void> {
  const perMinute = perMinuteFor(kind, config);
  let waited = 0;
  for (;;) {
    const verdict = await config.limit(`google:${kind}:${subject}`, perMinute);
    if (verdict.ok) return;
    const waitMs = (verdict.retryAfterSeconds ?? verdict.resetSeconds) * 1000;
    if (waited + waitMs > config.maxWaitMs) {
      throw new ServiceError("upstream_quota", "Google's per-user limit for this account is used up. Retry after the delay.", {
        retryAfterSeconds: verdict.retryAfterSeconds ?? verdict.resetSeconds,
      });
    }
    await config.sleep(waitMs);
    waited += waitMs;
  }
}

/** Exponential backoff with full jitter: a random wait in [0, base * 2^attempt]. */
export function backoffMs(attempt: number, base: number, random: () => number): number {
  return Math.round(random() * base * 2 ** attempt);
}

async function guarded<T>(kind: QuotaKind, subject: string, config: QuotaConfig, call: () => Promise<T>): Promise<T> {
  await acquire(kind, subject, config);
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const status = upstreamStatus(err);
      const retryable = status === 429 || (!isWriteKind(kind) && status !== null && status >= 500);
      if (!retryable || attempt >= config.retries) throw err;
      await config.sleep(backoffMs(attempt + 1, config.baseBackoffMs, config.random));
      // A retry is another request to Google, so it takes a slot too.
      await acquire(kind, subject, config);
    }
  }
}

export function withGoogleQuota(google: GoogleClient, subject: string, overrides: Partial<QuotaConfig> = {}): GoogleClient {
  const config = { ...DEFAULT_QUOTA, ...overrides };
  const read = <T>(call: () => Promise<T>) => guarded("read", subject, config, call);
  const write = <T>(call: () => Promise<T>) => guarded("write", subject, config, call);
  const sheetsRead = <T>(call: () => Promise<T>) => guarded("sheets-read", subject, config, call);
  const sheetsWrite = <T>(call: () => Promise<T>) => guarded("sheets-write", subject, config, call);
  return {
    listDocuments: (token, folderIds) => read(() => google.listDocuments(token, folderIds)),
    fetchDocument: (token, fileId) => read(() => google.fetchDocument(token, fileId)),
    createDocument: (token, title, folderId) => write(() => google.createDocument(token, title, folderId)),
    batchUpdate: (token, fileId, requests) => write(() => google.batchUpdate(token, fileId, requests)),
    ...(google.driveMeta ? { driveMeta: (token: string, fileId: string) => read(() => google.driveMeta!(token, fileId)) } : {}),
    ...(google.parentsOf ? { parentsOf: (token: string, fileId: string) => read(() => google.parentsOf!(token, fileId)) } : {}),
    ...(google.folderNames ? { folderNames: (token: string, folderIds: readonly string[]) => read(() => google.folderNames!(token, folderIds)) } : {}),
    ...(google.moveFile ? { moveFile: (token: string, fileId: string, toFolderId: string) => write(() => google.moveFile!(token, fileId, toFolderId)) } : {}),
    ...(google.getDriveFile ? { getDriveFile: (token: string, fileId: string) => read(() => google.getDriveFile!(token, fileId)) } : {}),
    ...(google.getDriveFolder ? { getDriveFolder: (token: string, folderId: string) => read(() => google.getDriveFolder!(token, folderId)) } : {}),
    ...(google.findDriveFoldersByAppProperties ? { findDriveFoldersByAppProperties: (token: string, props: Record<string, string>, parentId: string) => read(() => google.findDriveFoldersByAppProperties!(token, props, parentId)) } : {}),
    ...(google.createDriveFolder ? { createDriveFolder: (token: string, input: { name: string; parentId: string; appProperties: Record<string, string> }) => write(() => google.createDriveFolder!(token, input)) } : {}),
    ...(google.listChildFolders ? { listChildFolders: (token: string, parentId: string) => read(() => google.listChildFolders!(token, parentId)) } : {}),
    ...(google.listFolderTree ? { listFolderTree: (token: string, rootId: string) => read(() => google.listFolderTree!(token, rootId)) } : {}),
    ...(google.createSpreadsheet ? { createSpreadsheet: (token: string, input: { name: string; parentId: string; appProperties: Record<string, string> }) => sheetsWrite(() => google.createSpreadsheet!(token, input)) } : {}),
    ...(google.copySpreadsheet ? { copySpreadsheet: (token: string, fileId: string, input: { name: string; parentId: string; appProperties: Record<string, string> }) => sheetsWrite(() => google.copySpreadsheet!(token, fileId, input)) } : {}),
    ...(google.trashSpreadsheet ? { trashSpreadsheet: (token: string, fileId: string) => sheetsWrite(() => google.trashSpreadsheet!(token, fileId)) } : {}),
    ...(google.getSpreadsheet ? { getSpreadsheet: (token: string, fileId: string) => sheetsRead(() => google.getSpreadsheet!(token, fileId)) } : {}),
    ...(google.getSheetValues ? { getSheetValues: (token: string, fileId: string, range: string) => sheetsRead(() => google.getSheetValues!(token, fileId, range)) } : {}),
    ...(google.batchGetSheetValues ? { batchGetSheetValues: (token: string, requests: { fileId: string; range: string }[]) => sheetsRead(() => google.batchGetSheetValues!(token, requests)) } : {}),
    ...(google.updateSheetValues ? { updateSheetValues: (token: string, fileId: string, range: string, values: string[][]) => sheetsWrite(() => google.updateSheetValues!(token, fileId, range, values)) } : {}),
    ...(google.batchUpdateSpreadsheet ? { batchUpdateSpreadsheet: (token: string, fileId: string, requests: object[]) => sheetsWrite(() => google.batchUpdateSpreadsheet!(token, fileId, requests)) } : {}),
  };
}
