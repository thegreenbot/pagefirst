import { createHash } from "node:crypto";
import type { PagePresentation, SiteThemeConfig } from "@/lib/site/theme-config";
import { DEV_MOCK_SITE_ID, DEV_MOCK_SUB } from "./identity";
import { ensureDevPersistLoaded, noteDevPersistWrite } from "./persist";

/**
 * In-memory site theme config and page presentation for dev-mock (#263).
 * One site per owner, held on globalThis so a dev-server reload keeps it.
 * Optional disk persistence is #268.
 */

type MemorySite = {
  config: SiteThemeConfig | null;
  presentations: Map<string, PagePresentation>;
};

type MemoryState = { sites: Map<string, MemorySite> };

export type MemoryThemesSnapshot = {
  sites: Record<string, { config: SiteThemeConfig | null; presentations: Record<string, PagePresentation> }>;
};

const holder = globalThis as typeof globalThis & { __pagefirstDevThemes?: MemoryState };

function state(): MemoryState {
  ensureDevPersistLoaded();
  return (holder.__pagefirstDevThemes ??= { sites: new Map() });
}

/** A stable site id. The mock user always gets DEV_MOCK_SITE_ID. */
export function memorySiteId(sub: string): string {
  if (sub === DEV_MOCK_SUB) return DEV_MOCK_SITE_ID;
  return `site_dev_${createHash("sha256").update(sub).digest("hex").slice(0, 16)}`;
}

function site(siteId: string): MemorySite {
  const sites = state().sites;
  let row = sites.get(siteId);
  if (!row) {
    row = { config: null, presentations: new Map() };
    sites.set(siteId, row);
  }
  return row;
}

export function readMemoryConfig(siteId: string): SiteThemeConfig | null {
  return state().sites.get(siteId)?.config ?? null;
}

export function writeMemoryConfig(siteId: string, config: SiteThemeConfig): void {
  site(siteId).config = config;
  noteDevPersistWrite();
}

export function readMemoryPresentation(siteId: string, fileId: string): PagePresentation | null {
  return state().sites.get(siteId)?.presentations.get(fileId) ?? null;
}

export function writeMemoryPresentation(siteId: string, fileId: string, presentation: PagePresentation): void {
  site(siteId).presentations.set(fileId, presentation);
  noteDevPersistWrite();
}

/** Drops every in-memory site. The next read stores the default theme again. */
export function resetMemoryThemes(): void {
  state().sites.clear();
  noteDevPersistWrite();
}

export function exportMemoryThemes(): MemoryThemesSnapshot {
  const sites: MemoryThemesSnapshot["sites"] = {};
  for (const [siteId, row] of (holder.__pagefirstDevThemes?.sites ?? new Map()).entries()) {
    sites[siteId] = {
      config: row.config ? structuredClone(row.config) : null,
      presentations: Object.fromEntries([...row.presentations.entries()].map(([id, value]) => [id, structuredClone(value)])),
    };
  }
  return { sites };
}

export function importMemoryThemes(snapshot: MemoryThemesSnapshot): void {
  const next: MemoryState = { sites: new Map() };
  for (const [siteId, row] of Object.entries(snapshot.sites ?? {})) {
    next.sites.set(siteId, {
      config: row.config ? structuredClone(row.config) : null,
      presentations: new Map(Object.entries(row.presentations ?? {}).map(([id, value]) => [id, structuredClone(value)])),
    });
  }
  holder.__pagefirstDevThemes = next;
}
