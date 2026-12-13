/**
 * Local image store for dev-mock (#265). Serves `/api/media` without Google Drive:
 * process memory (survives HMR via globalThis), or files under `.pagefirst-dev/media/`
 * when that folder is used. Seeds cover the about fixture and a couple of extras so
 * image blocks and alt text render offline. The temporary Drive share used for
 * insertInlineImage (#20) is simulated here and never calls Google.
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomInt } from "node:crypto";
import { recordAudit } from "@/lib/audit";
import { isMediaId, isSafeId } from "@/lib/page/types";
import { devMockEnabled } from "./mode";

export type DevMediaRecord = { mime: string; bytes: Uint8Array };

export type PendingTempShare = {
  id: string;
  driveFileId: string;
  createdAt: string;
};

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const MAX_BYTES = 2_000_000;
const MAX_UPLOADS = 24;
const DEV_DIR = ".pagefirst-dev";
const MEDIA_DIR = "media";

const SEEDS: Record<string, { mime: string; svg: string }> = {
  "sample-studio": {
    mime: "image/svg+xml",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">',
      '<rect width="640" height="360" fill="#e4efe9"/>',
      '<text x="320" y="180" text-anchor="middle" dominant-baseline="central" fill="#1a4738" font-family="sans-serif" font-size="64">Studio</text>',
      "</svg>",
    ].join(""),
  },
  "sample-portrait": {
    mime: "image/svg+xml",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 480 640">',
      '<rect width="480" height="640" fill="#dfe8f2"/>',
      '<text x="240" y="320" text-anchor="middle" dominant-baseline="central" fill="#1e3a5f" font-family="sans-serif" font-size="48">Portrait</text>',
      "</svg>",
    ].join(""),
  },
  "sample-wide": {
    mime: "image/svg+xml",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="320" viewBox="0 0 960 320">',
      '<rect width="960" height="320" fill="#f3ebe0"/>',
      '<text x="480" y="160" text-anchor="middle" dominant-baseline="central" fill="#5c3d1e" font-family="sans-serif" font-size="56">Wide</text>',
      "</svg>",
    ].join(""),
  },
};

function labelled(width: number, height: number, fill: string, ink: string, label: string): { mime: string; svg: string } {
  return {
    mime: "image/svg+xml",
    svg: [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<rect width="${width}" height="${height}" fill="${fill}"/>`,
      `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" dominant-baseline="central" fill="${ink}" font-family="sans-serif" font-size="${Math.round(Math.min(width, height) / 6)}">${label}</text>`,
      "</svg>",
    ].join(""),
  };
}

// Images the seed pages in lib/dev/seed reference, so a fresh --reset renders them instead of 404ing.
Object.assign(SEEDS, {
  "seed-hero": labelled(1200, 480, "#e4efe9", "#1a4738", "Hero"),
  "seed-inline-a": labelled(640, 360, "#dfe8f2", "#1e3a5f", "Inline A"),
  "seed-inline-b": labelled(640, 360, "#f3ebe0", "#5c3d1e", "Inline B"),
  "seed-col-side": labelled(480, 360, "#ece4f2", "#40285c", "Side"),
  "seed-image": labelled(640, 360, "#e4efe9", "#1a4738", "Image"),
});

export const DEV_MEDIA_SEED_IDS = Object.keys(SEEDS) as readonly string[];

type Env = Readonly<Record<string, string | undefined>>;

const TRUTHY = new Set(["1", "true", "yes", "on"]);

/**
 * True when mock media should also read and write `.pagefirst-dev/media/` files.
 * Persist (#268) uses `state.json` instead; this is a separate opt-in file store.
 */
export function devMediaDiskEnabled(env: Env = process.env): boolean {
  return TRUTHY.has((env.PAGEFIRST_DEV_MEDIA_DISK ?? "").trim().toLowerCase());
}

function seedMap(): Map<string, DevMediaRecord> {
  const out = new Map<string, DevMediaRecord>();
  const encode = new TextEncoder();
  for (const [id, seed] of Object.entries(SEEDS)) {
    out.set(id, { mime: seed.mime, bytes: encode.encode(seed.svg) });
  }
  return out;
}

function extensionFor(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/gif") return "gif";
  if (mime === "image/webp") return "webp";
  if (mime === "image/svg+xml") return "svg";
  return "bin";
}

function mimeFromName(name: string): string {
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".gif")) return "image/gif";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function newMediaId(existing: Set<string>): string {
  for (;;) {
    let suffix = "";
    for (let index = 0; index < 8; index += 1) suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
    const id = `m_${suffix}`;
    if (!existing.has(id)) return id;
  }
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function mediaRoot(cwd = process.cwd()): string {
  return join(cwd, DEV_DIR, MEDIA_DIR);
}

type Holder = typeof globalThis & {
  __pagefirstDevMedia?: Map<string, DevMediaRecord>;
  __pagefirstDevMediaShares?: Map<string, PendingTempShare>;
  __pagefirstDevMediaDiskLoaded?: boolean;
};

function holder(): Holder {
  return globalThis as Holder;
}

function files(): Map<string, DevMediaRecord> {
  const h = holder();
  if (!h.__pagefirstDevMedia) h.__pagefirstDevMedia = seedMap();
  return h.__pagefirstDevMedia;
}

function shares(): Map<string, PendingTempShare> {
  const h = holder();
  if (!h.__pagefirstDevMediaShares) h.__pagefirstDevMediaShares = new Map();
  return h.__pagefirstDevMediaShares;
}

function loadDiskIfNeeded(cwd = process.cwd()): void {
  if (!devMediaDiskEnabled()) return;
  const h = holder();
  if (h.__pagefirstDevMediaDiskLoaded) return;
  h.__pagefirstDevMediaDiskLoaded = true;
  const dir = mediaRoot(cwd);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const store = files();
  for (const name of names) {
    const id = name.replace(/\.[^.]+$/, "");
    if (!isSafeId(id) || store.has(id)) continue;
    try {
      const bytes = new Uint8Array(readFileSync(join(dir, name)));
      store.set(id, { mime: mimeFromName(name), bytes });
    } catch {
      // Skip unreadable files; seeds and later uploads still work.
    }
  }
}

function writeDisk(id: string, record: DevMediaRecord, cwd = process.cwd()): void {
  if (!devMediaDiskEnabled()) return;
  const dir = mediaRoot(cwd);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.${extensionFor(record.mime)}`), record.bytes);
}

/** Seed images plus any uploads. Used by `/api/media` when dev-mock is on. */
export async function saveDevMedia(bytes: Uint8Array, mime: string, cwd = process.cwd()): Promise<{ id: string }> {
  if (bytes.byteLength > MAX_BYTES) throw new Error("Image is too large");
  loadDiskIfNeeded(cwd);
  const store = files();
  let uploads = 0;
  for (const id of store.keys()) {
    if (!Object.hasOwn(SEEDS, id)) uploads += 1;
  }
  if (uploads >= MAX_UPLOADS) throw new Error("Image library is full");
  const id = newMediaId(new Set(store.keys()));
  const record = { mime, bytes: copyBytes(bytes) };
  store.set(id, record);
  writeDisk(id, record, cwd);
  return { id };
}

export async function readDevMedia(id: string, cwd = process.cwd()): Promise<DevMediaRecord | null> {
  loadDiskIfNeeded(cwd);
  const found = files().get(id);
  if (!found) return null;
  return { mime: found.mime, bytes: copyBytes(found.bytes) };
}

/**
 * Stores bytes under a known id (Docs inline object id, or a seed). Does not
 * mint a new `m_*` id and does not count against the upload cap (#245).
 */
export async function cacheDevMedia(id: string, bytes: Uint8Array, mime: string, cwd = process.cwd()): Promise<void> {
  if (bytes.byteLength > MAX_BYTES) throw new Error("Image is too large");
  if (!isMediaId(id)) throw new Error("Invalid media id");
  loadDiskIfNeeded(cwd);
  const record = { mime, bytes: copyBytes(bytes) };
  files().set(id, record);
  // Disk reload only accepts isSafeId names; kix.… ids stay in memory for the process.
  if (isSafeId(id)) writeDisk(id, record, cwd);
}

/** Clears uploads and pending shares; restores seed images. Wipes the on-disk folder when disk mode is on. */
export function resetDevMedia(cwd = process.cwd()): void {
  const h = holder();
  h.__pagefirstDevMedia = seedMap();
  h.__pagefirstDevMediaShares = new Map();
  h.__pagefirstDevMediaDiskLoaded = false;
  if (devMediaDiskEnabled()) {
    rmSync(mediaRoot(cwd), { recursive: true, force: true });
  }
}

export type DevMediaSnapshot = { id: string; mime: string; bytesBase64: string }[];

/** Snapshot for `.pagefirst-dev/state.json` (#268) while mock media is in use. */
export function exportDevMedia(): DevMediaSnapshot {
  return [...files().entries()].map(([id, record]) => ({
    id,
    mime: record.mime,
    bytesBase64: Buffer.from(record.bytes).toString("base64"),
  }));
}

export function importDevMedia(snapshot: DevMediaSnapshot): void {
  const next = seedMap();
  for (const row of snapshot) {
    if (!row || typeof row.id !== "string" || typeof row.mime !== "string" || typeof row.bytesBase64 !== "string") continue;
    if (!isSafeId(row.id)) continue;
    next.set(row.id, { mime: row.mime, bytes: new Uint8Array(Buffer.from(row.bytesBase64, "base64")) });
  }
  const h = holder();
  h.__pagefirstDevMedia = next;
  h.__pagefirstDevMediaDiskLoaded = true;
}

/** Test / panel hook: ids currently held, seeds included. */
export function listDevMediaIds(): string[] {
  return [...files().keys()].sort();
}

export function pendingTempShares(): PendingTempShare[] {
  return [...shares().values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Simulates the #20 temporary public Drive share around an insertInlineImage.
 * Records create and remove (and audits them); never talks to Google.
 */
export async function withSimulatedTempShare<T>(
  driveFileId: string,
  run: () => Promise<T>,
  options: { actorSub?: string | null; requestId?: string | null } = {},
): Promise<T> {
  const id = `share_${Date.now().toString(36)}_${randomInt(1e6).toString(36)}`;
  const pending: PendingTempShare = { id, driveFileId, createdAt: new Date().toISOString() };
  shares().set(id, pending);
  await recordAudit({
    event: "drive.temp_share.created",
    outcome: "ok",
    fileId: driveFileId,
    actorSub: options.actorSub ?? null,
    requestId: options.requestId ?? null,
    status: 200,
  });
  try {
    return await run();
  } finally {
    shares().delete(id);
    await recordAudit({
      event: "drive.temp_share.removed",
      outcome: "ok",
      fileId: driveFileId,
      actorSub: options.actorSub ?? null,
      requestId: options.requestId ?? null,
      status: 200,
    });
  }
}

/** Origin Docs uses to fetch uploaded images during mock insert. */
export function mockMediaBase(env: Env = process.env): string {
  const app = env.APP_URL?.trim();
  if (app) return app.replace(/\/+$/, "");
  return "http://127.0.0.1:3847";
}

/** Whether `/api/media` should use this store. */
export function isDevMediaStore(env: Env = process.env): boolean {
  return devMockEnabled(env);
}
