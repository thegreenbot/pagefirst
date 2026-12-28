/**
 * Operator bootstrap: publish marketing pages to R2 and point marketing hosts
 * at {@link MARKETING_SITE_ID}. Run when R2 + PUBLISH_DOMAIN are configured.
 *
 * Apex and www under the publish domain are allowed here: they are not reserved
 * customer labels (`app` is). `normalizeHostname` still refuses them as
 * *customer* custom domains; this path is operator-only.
 */

import { databaseConfigured, query } from "@/lib/db/client";
import { renderPageHtml } from "@/lib/page/render";
import { putHost, putSiteAsset, putSitePage, r2Configured } from "@/lib/publish/r2";
import { memorySitePagePaths, memorySitePagesEnabled } from "@/lib/site/memory-pages";
import { marketingPages } from "./pages";
import { MARKETING_SITE_ID, marketingHostnames } from "./site";

/** Paths that already have a Drive-backed `site_pages` row, so a deploy must not overwrite them. */
export async function marketingDrivePaths(): Promise<Set<string>> {
  if (memorySitePagesEnabled()) return memorySitePagePaths(MARKETING_SITE_ID);
  if (!databaseConfigured()) return new Set();
  const rows = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1", [MARKETING_SITE_ID]);
  return new Set(rows.map((row) => row.path));
}

export async function publishMarketingSite(): Promise<{ uploaded: number; hosts: string[] }> {
  if (!r2Configured()) throw new Error("Publishing storage is not configured");
  const live = await marketingDrivePaths();
  let uploaded = 0;
  for (const page of marketingPages()) {
    // Drive-backed rows are the live source of truth (#355). Fresh databases
    // with no rows still get the TypeScript fallback.
    if (live.has(page.path)) continue;
    const { html, csp, assets } = renderPageHtml(page, "publish");
    await putSitePage(MARKETING_SITE_ID, page.path, html, csp);
    uploaded += 1;
    for (const asset of assets) {
      await putSiteAsset(MARKETING_SITE_ID, asset.path, asset.body, asset.contentType);
      uploaded += 1;
    }
  }
  const hosts = marketingHostnames().filter(
    (host) =>
      host.includes(".") &&
      !host.endsWith(".vercel.app") &&
      host !== "localhost" &&
      !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host),
  );
  for (const host of hosts) {
    await putHost(host, MARKETING_SITE_ID);
  }
  return { uploaded, hosts };
}
