import { createHash, randomInt } from "node:crypto";
import { databaseConfigured, query } from "@/lib/db/client";
import {
  cacheDevMedia,
  exportDevMedia,
  importDevMedia,
  isDevMediaStore,
  readDevMedia,
  resetDevMedia,
  saveDevMedia,
} from "@/lib/dev/media";
import { devMockEnabled } from "@/lib/dev/mode";
import { devPersistEnabled, ensureDevPersistLoaded, noteDevPersistWrite } from "@/lib/dev/persist";

type MediaRecord = {
  mime: string;
  bytes: Uint8Array;
};

export type MemoryMediaSnapshot = { id: string; mime: string; bytesBase64: string }[];

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const MAX_BYTES = 2_000_000;
const MAX_UPLOADS = 24;
const SEED_ID = "sample-studio";

const STUDIO_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">',
  '<rect width="640" height="360" fill="#e4efe9"/>',
  '<text x="320" y="180" text-anchor="middle" dominant-baseline="central" fill="#1a4738" font-family="sans-serif" font-size="64">Studio</text>',
  "</svg>",
].join("");

const mediaHolder = globalThis as typeof globalThis & {
  __pageFirstMedia?: Map<string, MediaRecord>;
};

function seedRecord(): MediaRecord {
  return {
    mime: "image/svg+xml",
    bytes: new TextEncoder().encode(STUDIO_SVG),
  };
}

function mediaMap(): Map<string, MediaRecord> {
  if (devPersistEnabled()) ensureDevPersistLoaded();
  if (!mediaHolder.__pageFirstMedia) {
    mediaHolder.__pageFirstMedia = new Map<string, MediaRecord>([[SEED_ID, seedRecord()]]);
  }
  return mediaHolder.__pageFirstMedia;
}

function newMediaId(): string {
  let suffix = "";
  for (let index = 0; index < 8; index += 1) {
    suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  }
  return `m_${suffix}`;
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function checkSize(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_BYTES) {
    throw new Error("Image is too large");
  }
}

/**
 * Stores an uploaded image (#18). In dev-mock, bytes go to the local mock store
 * (#265) instead of Drive or Postgres. Otherwise Postgres when configured, else
 * this process's memory with one shared cap.
 */
export async function saveMedia(bytes: Uint8Array, mime: string, ownerKey = "local"): Promise<{ id: string }> {
  checkSize(bytes);
  if (isDevMediaStore()) {
    const saved = await saveDevMedia(bytes, mime);
    noteDevPersistWrite();
    return saved;
  }
  if (databaseConfigured()) {
    const [row] = await query<{ uploads: number }>("SELECT count(*)::int AS uploads FROM media WHERE owner_key = $1", [ownerKey]);
    if ((row?.uploads ?? 0) >= MAX_UPLOADS) throw new Error("Image library is full");
    const id = newMediaId();
    await query("INSERT INTO media (id, owner_key, mime, bytes) VALUES ($1, $2, $3, $4)", [id, ownerKey, mime, Buffer.from(bytes)]);
    return { id };
  }
  const media = mediaMap();
  let uploads = 0;
  for (const id of media.keys()) {
    if (id !== SEED_ID) uploads += 1;
  }
  if (uploads >= MAX_UPLOADS) {
    throw new Error("Image library is full");
  }
  let id = newMediaId();
  while (media.has(id)) id = newMediaId();
  media.set(id, { mime, bytes: copyBytes(bytes) });
  if (devMockEnabled()) noteDevPersistWrite();
  return { id };
}

/** `viewerKey` limits the read to media that account owns (set whenever a database holds the media). */
/** The owner key media is stored under for a signed-in account (the same key rate limits use for it). */
export function mediaOwnerKey(sub: string): string {
  return `sub:${createHash("sha256").update(sub).digest("hex").slice(0, 24)}`;
}

export async function readMedia(id: string, viewerKey?: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
  if (isDevMediaStore()) {
    return readDevMedia(id);
  }
  if (databaseConfigured() && id !== SEED_ID) {
    const [row] = viewerKey === undefined
      ? await query<{ mime: string; bytes: Buffer }>("SELECT mime, bytes FROM media WHERE id = $1", [id])
      : await query<{ mime: string; bytes: Buffer }>("SELECT mime, bytes FROM media WHERE id = $1 AND owner_key = $2", [id, viewerKey]);
    return row ? { mime: row.mime, bytes: new Uint8Array(row.bytes) } : null;
  }
  const found = mediaMap().get(id);
  if (!found) return null;
  return { mime: found.mime, bytes: copyBytes(found.bytes) };
}

export function exportMemoryMedia(): MemoryMediaSnapshot {
  if (isDevMediaStore()) return exportDevMedia();
  const media = mediaHolder.__pageFirstMedia ?? new Map<string, MediaRecord>([[SEED_ID, seedRecord()]]);
  return [...media.entries()].map(([id, record]) => ({
    id,
    mime: record.mime,
    bytesBase64: Buffer.from(record.bytes).toString("base64"),
  }));
}

export function importMemoryMedia(snapshot: MemoryMediaSnapshot): void {
  if (isDevMediaStore()) {
    importDevMedia(snapshot);
    return;
  }
  const next = new Map<string, MediaRecord>();
  for (const row of snapshot) {
    if (!row || typeof row.id !== "string" || typeof row.mime !== "string" || typeof row.bytesBase64 !== "string") continue;
    next.set(row.id, { mime: row.mime, bytes: new Uint8Array(Buffer.from(row.bytesBase64, "base64")) });
  }
  if (next.size === 0) next.set(SEED_ID, seedRecord());
  mediaHolder.__pageFirstMedia = next;
}

/** Restores seed images only (used by mock reset / persist wipe). */
export function seedMemoryMedia(): void {
  if (isDevMediaStore()) {
    resetDevMedia();
    return;
  }
  mediaHolder.__pageFirstMedia = new Map<string, MediaRecord>([[SEED_ID, seedRecord()]]);
}

/**
 * Stores bytes under a known id (Docs inline object id, or a seed). Does not
 * mint a new `m_*` id. A cached image counts toward the owner's library like an upload.
 */
export async function cacheMedia(id: string, bytes: Uint8Array, mime: string, ownerKey = "local"): Promise<void> {
  checkSize(bytes);
  if (isDevMediaStore()) {
    await cacheDevMedia(id, bytes, mime);
    noteDevPersistWrite();
    return;
  }
  if (databaseConfigured() && id !== SEED_ID) {
    // Cached Doc images count toward the owner's library, and one account can't replace another's row.
    const [existing] = await query<{ owner_key: string }>("SELECT owner_key FROM media WHERE id = $1", [id]);
    if (existing && existing.owner_key !== ownerKey) throw new Error("This image id belongs to another account");
    if (!existing) {
      const [row] = await query<{ uploads: number }>("SELECT count(*)::int AS uploads FROM media WHERE owner_key = $1", [ownerKey]);
      if ((row?.uploads ?? 0) >= MAX_UPLOADS) throw new Error("Image library is full");
    }
    await query(
      `INSERT INTO media (id, owner_key, mime, bytes) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes WHERE media.owner_key = EXCLUDED.owner_key`,
      [id, ownerKey, mime, Buffer.from(bytes)],
    );
    return;
  }
  mediaMap().set(id, { mime, bytes: copyBytes(bytes) });
  if (devMockEnabled()) noteDevPersistWrite();
}
