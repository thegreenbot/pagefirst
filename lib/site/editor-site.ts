import { databaseConfigured, query } from "@/lib/db/client";
import { DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_SITE_ID, DEV_MOCK_SUB } from "@/lib/dev/identity";
import { devMockMemory } from "@/lib/dev/memory";
import { canAccessSite } from "@/lib/tenant/orgs";
import { isSiteId } from "./ids";
import { siteDisplayName } from "./root-folder";
import { siteForOwner } from "./theme-config";

export type EditorSite = { siteId: string; siteName: string };

function mockSitesFor(sub: string): string[] {
  if (sub !== DEV_MOCK_SUB) return [];
  return [DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_SITE_ID];
}

async function accessibleSiteIds(sub: string): Promise<string[]> {
  if (devMockMemory()) return mockSitesFor(sub);
  if (!databaseConfigured()) return [];
  const rows = await query<{ id: string }>(
    `SELECT s.id
       FROM org_members m
       JOIN organizations o ON o.id = m.org_id
       JOIN users u ON u.sub = m.sub
       JOIN sites s ON s.org_id = o.id
      WHERE m.sub = $1 AND (o.enforced_domain IS NULL OR u.hd = o.enforced_domain)
      ORDER BY (s.id = 'site_pagefirst') DESC, s.created_at, s.id`,
    [sub],
  );
  return rows.map((row) => row.id);
}

async function publishedSiteIds(fileId: string, allowed: readonly string[]): Promise<string[]> {
  if (!allowed.length || !databaseConfigured()) return [];
  const rows = await query<{ site_id: string }>(
    `SELECT DISTINCT site_id FROM site_pages WHERE file_id = $1 AND site_id = ANY($2::text[])`,
    [fileId, allowed],
  );
  return rows.map((row) => row.site_id);
}

/**
 * Picks the site for `/edit/[fileId]`. An explicit `?siteId=` wins after access
 * checks. Legacy `?site=1` never falls back to `site_pagefirst` when another
 * site is a better match: a unique published row, then a single accessible site.
 */
export async function resolveEditorSite(
  sub: string | null,
  fileId: string,
  requested: string | null,
): Promise<EditorSite | null> {
  if (!sub) return null;
  const allowed = await accessibleSiteIds(sub);
  if (requested) {
    if (!isSiteId(requested)) return null;
    if (devMockMemory()) {
      if (!allowed.includes(requested)) return null;
    } else if (!(await canAccessSite(sub, requested, "viewer"))) {
      return null;
    }
    return { siteId: requested, siteName: await siteDisplayName(requested) };
  }

  const published = await publishedSiteIds(fileId, allowed);
  if (published.length === 1) {
    const siteId = published[0]!;
    return { siteId, siteName: await siteDisplayName(siteId) };
  }

  if (allowed.length === 1) {
    const siteId = allowed[0]!;
    return { siteId, siteName: await siteDisplayName(siteId) };
  }

  // Multi-site drafts with no published row: do not guess site_pagefirst.
  if (allowed.length > 1) return null;

  try {
    const siteId = await siteForOwner(sub);
    return { siteId, siteName: await siteDisplayName(siteId) };
  } catch {
    return null;
  }
}

export async function canEditSite(sub: string, siteId: string): Promise<boolean> {
  if (devMockMemory()) return mockSitesFor(sub).includes(siteId);
  if (!databaseConfigured()) return false;
  return canAccessSite(sub, siteId, "editor");
}
