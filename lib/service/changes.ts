import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import type { ChangedInDoc, PageSummary } from "@/lib/page/types";
import { baseSnapshot, latestSnapshotTimes } from "@/lib/snapshots/store";

/**
 * "Changed in Google Doc" detection (#30, docs/adr/0006-import-model.md).
 *
 * Site level: the listing already carries each Doc's Drive `modifiedTime`
 * (one `files.list`), so changed pages are found by comparing it with the
 * newest snapshot, with no Docs call per page. Page level: the Doc's current
 * revision against the base snapshot's.
 */

/**
 * Marks each summary `changed` when its Drive modified time is later than when
 * the base snapshot was taken, and reuses stored snapshot/published paths so
 * site listings reflect resolved slugs without extra Docs reads (#450).
 */
export async function annotateChanged(
  pages: PageSummary[],
  provider: ProviderId = GOOGLE_PROVIDER,
  fallbackPaths?: ReadonlyMap<string, string>,
): Promise<PageSummary[]> {
  const times = await latestSnapshotTimes(pages.map((page) => page.fileId), provider);
  return pages.map((page) => {
    const base = times.get(page.fileId);
    const path = base?.path || fallbackPaths?.get(page.fileId) || page.path;
    if (!base || !page.modifiedTime) return path === page.path ? page : { ...page, path };
    // The snapshot's own Drive time when it has one, else when we took it.
    const since = Date.parse(base.docModifiedTime ?? base.createdAt);
    const modified = Date.parse(page.modifiedTime);
    if (Number.isNaN(since) || Number.isNaN(modified)) return path === page.path ? page : { ...page, path };
    return { ...page, path, changed: modified > since };
  });
}

/** The page-level answer: null unless the Doc's revision differs from the base snapshot's. */
export async function changedInDoc(
  fileId: string,
  currentRevisionId: string,
  meta: () => Promise<{ modifiedTime: string | null; modifiedBy: string | null }>,
  provider: ProviderId = GOOGLE_PROVIDER,
): Promise<ChangedInDoc | null> {
  const base = await baseSnapshot(fileId, provider);
  if (!base || !currentRevisionId || base.revisionId === currentRevisionId) return null;
  let found: { modifiedTime: string | null; modifiedBy: string | null } = { modifiedTime: null, modifiedBy: null };
  try {
    found = await meta();
  } catch {
    // Who and when are nice to have; the fact that it changed is not.
  }
  return { baseRevisionId: base.revisionId, ...found };
}
