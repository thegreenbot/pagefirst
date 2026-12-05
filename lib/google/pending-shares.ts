import { databaseConfigured, query } from "@/lib/db/client";

/**
 * Durable record of a temporary Drive "anyone with the link" permission (#20).
 * Written before insertInlineImage runs, cleared when the permission is removed.
 * Survives process death so a sweeper can finish the unshare.
 */

export type PendingShare = {
  fileId: string;
  permissionId: string;
  actorSub: string;
  createdAt: number;
};

type MemoryRow = PendingShare;
const holder = globalThis as typeof globalThis & { __pageFirstPendingShares?: Map<string, MemoryRow> };
const memory: Map<string, MemoryRow> = holder.__pageFirstPendingShares ?? new Map();
holder.__pageFirstPendingShares = memory;

function keyOf(fileId: string, permissionId: string): string {
  return `${fileId}\n${permissionId}`;
}

/** Clears in-process pending shares. Tests only. */
export function resetPendingSharesForTests(): void {
  memory.clear();
}

export async function recordPendingShare(share: Omit<PendingShare, "createdAt"> & { createdAt?: number }): Promise<void> {
  const createdAt = share.createdAt ?? Date.now();
  const row: PendingShare = {
    fileId: share.fileId,
    permissionId: share.permissionId,
    actorSub: share.actorSub,
    createdAt,
  };
  if (databaseConfigured()) {
    await query(
      `INSERT INTO pending_drive_shares (file_id, permission_id, actor_sub, created_at)
       VALUES ($1, $2, $3, to_timestamp($4::double precision / 1000.0))
       ON CONFLICT (file_id, permission_id) DO NOTHING`,
      [row.fileId, row.permissionId, row.actorSub, row.createdAt],
    );
    return;
  }
  memory.set(keyOf(row.fileId, row.permissionId), row);
}

export async function clearPendingShare(fileId: string, permissionId: string): Promise<void> {
  if (databaseConfigured()) {
    await query("DELETE FROM pending_drive_shares WHERE file_id = $1 AND permission_id = $2", [fileId, permissionId]);
    return;
  }
  memory.delete(keyOf(fileId, permissionId));
}

/** Shares older than `olderThanMs` (default: every pending share). Oldest first. */
export async function listPendingShares(olderThanMs = 0, now = Date.now()): Promise<PendingShare[]> {
  if (databaseConfigured()) {
    const rows = await query<{ file_id: string; permission_id: string; actor_sub: string; created_at: Date }>(
      `SELECT file_id, permission_id, actor_sub, created_at
         FROM pending_drive_shares
        WHERE created_at <= to_timestamp($1::double precision / 1000.0)
        ORDER BY created_at ASC`,
      [now - olderThanMs],
    );
    return rows.map((row) => ({
      fileId: row.file_id,
      permissionId: row.permission_id,
      actorSub: row.actor_sub,
      createdAt: row.created_at.getTime(),
    }));
  }
  const out: PendingShare[] = [];
  for (const row of memory.values()) {
    if (now - row.createdAt >= olderThanMs) out.push(row);
  }
  out.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}
