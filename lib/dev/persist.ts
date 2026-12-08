import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exportMemoryMedia, importMemoryMedia, seedMemoryMedia } from "@/lib/media";
import { applyPersistedDocs, exportPersistedDocs } from "./docs";
import { devMockEnabled } from "./mode";
import type { MockDocsSnapshot } from "./mock-docs";
import { exportMemoryThemes, importMemoryThemes, type MemoryThemesSnapshot } from "./theme-memory";

/**
 * Optional disk persistence for the local mock (#268). With PAGEFIRST_DEV_PERSIST=1,
 * mock Docs, in-memory media and site theme config round-trip through
 * `.pagefirst-dev/state.json`. Off by default so each start is clean. HMR still
 * keeps state on globalThis either way.
 */

type Env = Readonly<Record<string, string | undefined>>;

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const STATE_VERSION = 1;
export const DEV_PERSIST_DIR = ".pagefirst-dev";
export const DEV_PERSIST_FILE = "state.json";

type PersistedState = {
  version: number;
  docs: MockDocsSnapshot;
  themes: MemoryThemesSnapshot;
  media: ReturnType<typeof exportMemoryMedia>;
};

const holder = globalThis as typeof globalThis & {
  __pagefirstDevPersistLoaded?: boolean;
  __pagefirstDevPersistLoading?: boolean;
  __pagefirstDevPersistRoot?: string;
};

function resolveRoot(root?: string): string {
  return root ?? holder.__pagefirstDevPersistRoot ?? process.cwd();
}

/** Test helper: pin the persist directory (usually a temp folder). */
export function setDevPersistRoot(root: string | undefined): void {
  holder.__pagefirstDevPersistRoot = root;
}

function truthy(value: string | undefined): boolean {
  return TRUTHY.has((value ?? "").trim().toLowerCase());
}

/** True when the persist flag is set, whether or not mock mode is on. */
export function devPersistRequested(env: Env = process.env): boolean {
  return truthy(env.PAGEFIRST_DEV_PERSIST);
}

/** Disk persistence is only active in local dev-mock. */
export function devPersistEnabled(env: Env = process.env): boolean {
  return devMockEnabled(env) && devPersistRequested(env);
}

export function persistStatePath(root = process.cwd()): string {
  return path.join(root, DEV_PERSIST_DIR, DEV_PERSIST_FILE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseState(raw: unknown): PersistedState | null {
  if (!isRecord(raw) || raw.version !== STATE_VERSION) return null;
  if (!isRecord(raw.docs) || !Array.isArray(raw.docs.docs) || !Array.isArray(raw.docs.log) || typeof raw.docs.sequence !== "number") {
    return null;
  }
  if (!isRecord(raw.themes) || !isRecord(raw.themes.sites)) return null;
  if (!Array.isArray(raw.media)) return null;
  return {
    version: STATE_VERSION,
    docs: {
      docs: raw.docs.docs as object[],
      log: raw.docs.log as MockDocsSnapshot["log"],
      sequence: raw.docs.sequence,
    },
    themes: raw.themes as MemoryThemesSnapshot,
    media: raw.media as ReturnType<typeof exportMemoryMedia>,
  };
}

function readStateFile(root: string): PersistedState | null {
  const file = persistStatePath(root);
  if (!existsSync(file)) return null;
  try {
    return parseState(JSON.parse(readFileSync(file, "utf8")) as unknown);
  } catch {
    return null;
  }
}

function currentState(): PersistedState {
  return {
    version: STATE_VERSION,
    docs: exportPersistedDocs(),
    themes: exportMemoryThemes(),
    media: exportMemoryMedia(),
  };
}

/** Loads `.pagefirst-dev/state.json` once per process when persist is on. */
export function ensureDevPersistLoaded(root?: string): void {
  if (!devPersistEnabled()) return;
  if (holder.__pagefirstDevPersistLoaded) return;
  holder.__pagefirstDevPersistLoaded = true;
  holder.__pagefirstDevPersistLoading = true;
  try {
    const state = readStateFile(resolveRoot(root));
    if (!state) return;
    applyPersistedDocs(state.docs);
    importMemoryThemes(state.themes);
    importMemoryMedia(state.media);
  } finally {
    holder.__pagefirstDevPersistLoading = false;
  }
}

/** Writes the current mock stores to disk when persist is on. */
export function saveDevPersist(root?: string): void {
  if (!devPersistEnabled()) return;
  if (holder.__pagefirstDevPersistLoading) return;
  const base = resolveRoot(root);
  ensureDevPersistLoaded(base);
  const dir = path.join(base, DEV_PERSIST_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(persistStatePath(base), `${JSON.stringify(currentState(), null, 2)}\n`, "utf8");
}

/** Store mutation hook: save after a write when persist is on. */
export function noteDevPersistWrite(root?: string): void {
  saveDevPersist(root);
}

/** Deletes the state file. Used by `dev:mock -- --reset` and in-process reset. */
export function wipePersistedStateFile(root?: string): void {
  const base = resolveRoot(root);
  const file = persistStatePath(base);
  if (existsSync(file)) rmSync(file);
  const dir = path.join(base, DEV_PERSIST_DIR);
  if (existsSync(dir)) {
    try {
      rmSync(dir, { recursive: true });
    } catch {
      // Directory may hold other local files; leave it if removal fails.
    }
  }
}

/**
 * Clears persisted mock state on disk and marks this process as loaded-empty so
 * a later save does not revive a wiped file mid-session.
 */
export function wipeDevPersist(root?: string): void {
  wipePersistedStateFile(root);
  holder.__pagefirstDevPersistLoaded = true;
  if (devPersistEnabled()) seedMemoryMedia();
}

/** Runs `fn` without writing `.pagefirst-dev/state.json` (in-process reset). */
export function runWithoutDevPersistSave(fn: () => void): void {
  const previous = holder.__pagefirstDevPersistLoading;
  holder.__pagefirstDevPersistLoading = true;
  try {
    fn();
  } finally {
    holder.__pagefirstDevPersistLoading = previous;
  }
}

/** Test helper: forget the loaded flag so the next ensure re-reads disk. */
export function resetDevPersistLoadedFlag(): void {
  holder.__pagefirstDevPersistLoaded = false;
  holder.__pagefirstDevPersistLoading = false;
}
