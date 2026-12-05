import { recordAudit } from "@/lib/audit";
import { accessTokenFor } from "@/lib/auth/server-sessions";
import { clearPendingShare, listPendingShares, recordPendingShare } from "@/lib/google/pending-shares";

/**
 * Temporary Drive "anyone with the link" permissions for insertInlineImage (#20).
 *
 * Live commit prefers a non-public alternative: Google fetches the image from
 * `/api/media/<id>` (see `imageUri` in insert.ts), so no Drive share is created
 * for uploaded Pagefirst media. This module exists for any path that still needs
 * a Drive file to be briefly public: create the permission, persist it, run the
 * insert, and remove the permission in `finally`. A sweeper finishes shares left
 * behind when the process dies mid-insert.
 */

/** Shares older than this are eligible for the sweeper (a few minutes). */
export const SHARE_MAX_AGE_MS = 5 * 60 * 1000;

export type DriveShareClient = {
  createAnyoneReader(token: string, fileId: string): Promise<{ permissionId: string }>;
  deletePermission(token: string, fileId: string, permissionId: string): Promise<void>;
  /** Used by tests to assert a file is no longer public. */
  listPermissions?(token: string, fileId: string): Promise<{ id: string; type: string; role: string }[]>;
};

async function authorized(
  url: string,
  token: string,
  init: { method?: string; body?: string } = {},
): Promise<Response> {
  return fetch(url, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body,
  });
}

/** Google Drive permission calls used when a Drive file must be briefly public. */
export const driveShareClient: DriveShareClient = {
  async createAnyoneReader(token, fileId) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=id&supportsAllDrives=true`,
      token,
      { method: "POST", body: JSON.stringify({ role: "reader", type: "anyone" }) },
    );
    if (!res.ok) throw new Error(`Drive share create failed (${res.status})`);
    const json = (await res.json()) as { id?: string };
    if (!json.id) throw new Error("Drive share create returned no permission id");
    return { permissionId: json.id };
  },
  async deletePermission(token, fileId, permissionId) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`,
      token,
      { method: "DELETE" },
    );
    // 404 means the permission is already gone (another sweep, or the user removed it).
    if (!res.ok && res.status !== 404) throw new Error(`Drive share remove failed (${res.status})`);
  },
  async listPermissions(token, fileId) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id%2Ctype%2Crole)&supportsAllDrives=true`,
      token,
    );
    if (!res.ok) throw new Error(`Drive permissions list failed (${res.status})`);
    const json = (await res.json()) as { permissions?: { id?: string; type?: string; role?: string }[] };
    return (json.permissions ?? []).flatMap((p) =>
      p.id && p.type && p.role ? [{ id: p.id, type: p.type, role: p.role }] : [],
    );
  },
};

/** Public URL Google Docs can fetch once the file is link-shared. */
export function tempShareUri(fileId: string): string {
  return `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
}

export type TempShareContext = {
  token: string;
  fileId: string;
  /** Google account that owns the grant; needed so a sweeper can refresh a token. */
  actorSub: string;
  requestId?: string | null;
  client?: DriveShareClient;
};

/**
 * Creates an anyone-reader permission, records it, runs `work` with the public
 * URI, then removes the permission in `finally` (and audits both sides).
 */
export async function withTempPublicShare<T>(
  ctx: TempShareContext,
  work: (uri: string) => Promise<T>,
): Promise<T> {
  const client = ctx.client ?? driveShareClient;
  const { permissionId } = await client.createAnyoneReader(ctx.token, ctx.fileId);
  await recordPendingShare({ fileId: ctx.fileId, permissionId, actorSub: ctx.actorSub });
  await recordAudit({
    event: "drive.temp_share.created",
    outcome: "ok",
    actorSub: ctx.actorSub,
    fileId: ctx.fileId,
    requestId: ctx.requestId,
    // permission id is not Doc text; keep it in errorCode so an export can match create/remove.
    errorCode: `permission:${permissionId}`,
  });
  try {
    return await work(tempShareUri(ctx.fileId));
  } finally {
    await removeShare(client, ctx.token, ctx.fileId, permissionId, ctx.actorSub, ctx.requestId);
  }
}

async function removeShare(
  client: DriveShareClient,
  token: string,
  fileId: string,
  permissionId: string,
  actorSub: string,
  requestId?: string | null,
): Promise<void> {
  try {
    await client.deletePermission(token, fileId, permissionId);
    await clearPendingShare(fileId, permissionId);
    await recordAudit({
      event: "drive.temp_share.removed",
      outcome: "ok",
      actorSub,
      fileId,
      requestId,
      errorCode: `permission:${permissionId}`,
    });
  } catch (error) {
    await recordAudit({
      event: "drive.temp_share.removed",
      outcome: "error",
      actorSub,
      fileId,
      requestId,
      errorCode: `permission:${permissionId}:${error instanceof Error ? error.message : "remove_failed"}`,
    });
    // Leave the pending row so the sweeper retries.
  }
}

export type SweepDeps = {
  client?: DriveShareClient;
  tokenFor?: (sub: string) => Promise<string | null>;
  /** Shares at least this old are removed. Default SHARE_MAX_AGE_MS. */
  maxAgeMs?: number;
  now?: number;
};

/**
 * Removes pending shares older than `maxAgeMs`. Call from the jobs tick, or
 * after a crash recovery. Each entry uses the owner's stored Google grant.
 */
export async function sweepPendingShares(deps: SweepDeps = {}): Promise<{ removed: number; failed: number }> {
  const client = deps.client ?? driveShareClient;
  const tokenFor = deps.tokenFor ?? accessTokenFor;
  const maxAgeMs = deps.maxAgeMs ?? SHARE_MAX_AGE_MS;
  const now = deps.now ?? Date.now();
  const pending = await listPendingShares(maxAgeMs, now);
  let removed = 0;
  let failed = 0;
  for (const share of pending) {
    const token = await tokenFor(share.actorSub);
    if (!token) {
      failed += 1;
      continue;
    }
    try {
      await client.deletePermission(token, share.fileId, share.permissionId);
      await clearPendingShare(share.fileId, share.permissionId);
      await recordAudit({
        event: "drive.temp_share.removed",
        outcome: "ok",
        actorSub: share.actorSub,
        fileId: share.fileId,
        errorCode: `permission:${share.permissionId}:swept`,
      });
      removed += 1;
    } catch {
      failed += 1;
      await recordAudit({
        event: "drive.temp_share.removed",
        outcome: "error",
        actorSub: share.actorSub,
        fileId: share.fileId,
        errorCode: `permission:${share.permissionId}:sweep_failed`,
      });
    }
  }
  return { removed, failed };
}
