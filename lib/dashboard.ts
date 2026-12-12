import { createHash } from "node:crypto";
import { databaseConfigured, query } from "@/lib/db/client";
import { publishDomain } from "@/lib/publish/sites";

/** The browser editor currently uses the account's personal publishing site. */
export async function dashboardSite(sub: string | null) {
  if (!sub || !databaseConfigured()) return null;
  const [site] = await query<{ subdomain: string | null; home_file_id: string | null }>(
    `SELECT s.subdomain, (
       SELECT p.file_id FROM site_pages p
       WHERE p.site_id = s.id AND p.path = 'index'
       ORDER BY p.published_at DESC, p.file_id LIMIT 1
     ) AS home_file_id
     FROM sites s WHERE s.owner_sub = $1 ORDER BY s.created_at, s.id LIMIT 1`,
    [sub],
  );
  if (!site) return null;
  const domain = publishDomain();
  return {
    hostname: site.subdomain && domain ? `${site.subdomain}.${domain}` : null,
    homeFileId: site.home_file_id,
  };
}

export function dashboardStorageKey(sample: boolean, sub: string | null) {
  const profile = sample ? "sample" : sub ? createHash("sha256").update(sub).digest("hex") : "google";
  return `pagefirst:dashboard-widgets:${profile}`;
}
