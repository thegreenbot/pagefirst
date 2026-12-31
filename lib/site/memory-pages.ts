import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { devMockMemory } from "@/lib/dev/memory";

/**
 * Published-page rows for `dev:mock` without Postgres (#355). Production and
 * tests with DATABASE_URL keep using `site_pages`.
 */

export type MemorySitePage = { fileId: string; path: string; revisionId: string | null; provider: ProviderId };

const holder = globalThis as typeof globalThis & { __pagefirstDevSitePages?: Map<string, MemorySitePage[]> };

function store(): Map<string, MemorySitePage[]> {
  return (holder.__pagefirstDevSitePages ??= new Map());
}

export function memorySitePagesEnabled(): boolean {
  return devMockMemory();
}

export function resetMemorySitePages(): void {
  store().clear();
}

export function listMemorySitePages(siteId: string, provider: ProviderId = GOOGLE_PROVIDER): MemorySitePage[] {
  return (store().get(siteId) ?? []).filter((row) => row.provider === provider);
}

export function recordMemorySitePage(
  siteId: string,
  page: { fileId: string; path: string; revisionId?: string | null; provider?: ProviderId },
): void {
  const provider = page.provider ?? GOOGLE_PROVIDER;
  const rows = store().get(siteId) ?? [];
  const next = rows.filter((row) => !(row.fileId === page.fileId && row.provider === provider));
  next.push({ fileId: page.fileId, path: page.path, revisionId: page.revisionId ?? null, provider });
  store().set(siteId, next);
}

/** Drops a mock published row. Returns whether the page was live. */
export function removeMemorySitePage(siteId: string, fileId: string, provider: ProviderId = GOOGLE_PROVIDER): boolean {
  const rows = store().get(siteId) ?? [];
  const next = rows.filter((row) => !(row.fileId === fileId && row.provider === provider));
  store().set(siteId, next);
  return next.length !== rows.length;
}

export function memorySitePagePaths(siteId: string): Set<string> {
  return new Set(listMemorySitePages(siteId).map((row) => row.path));
}
