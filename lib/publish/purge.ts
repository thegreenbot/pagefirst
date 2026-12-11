/**
 * Clears the Worker's edge cache for pages that just changed (the Worker holds
 * each page for its Cache-Control lifetime, 60 seconds for HTML). Best effort:
 * with CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_TOKEN (a token with only
 * Zone → Cache Purge) set, a publish or unpublish is visible at once on the
 * pagefirst.io address; without them, or if the call fails, the change shows
 * within the page's 60-second lifetime. Custom domains are not purged and
 * follow the same 60 seconds.
 */

const API = "https://api.cloudflare.com/client/v4";
const BATCH = 30;

export function purgeConfigured(): boolean {
  return !!process.env.CLOUDFLARE_ZONE_ID?.trim() && !!process.env.CLOUDFLARE_PURGE_TOKEN?.trim();
}

/** The URL a visitor requests for a page path: "index" is the site root. */
export function pageUrl(hostname: string, pagePath: string): string {
  const path = pagePath.replace(/^\/+/, "");
  return `https://${hostname}/${path === "index" ? "" : path}`;
}

/** Purges URLs from the edge cache. Never throws; returns how many were accepted. */
export async function purgeUrls(urls: string[]): Promise<number> {
  const zone = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const token = process.env.CLOUDFLARE_PURGE_TOKEN?.trim();
  if (!zone || !token || urls.length === 0) return 0;
  let purged = 0;
  for (let i = 0; i < urls.length; i += BATCH) {
    const files = urls.slice(i, i + BATCH);
    try {
      const response = await fetch(`${API}/zones/${encodeURIComponent(zone)}/purge_cache`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ files }),
        signal: AbortSignal.timeout(10_000),
      });
      await response.arrayBuffer().catch(() => undefined);
      if (response.ok) purged += files.length;
      else console.error(JSON.stringify({ level: "warn", type: "cache_purge_failed", status: response.status }));
    } catch {
      console.error(JSON.stringify({ level: "warn", type: "cache_purge_failed" }));
    }
  }
  return purged;
}
