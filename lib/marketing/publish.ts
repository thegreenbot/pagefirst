/**
 * Operator bootstrap: publish marketing pages to R2 and point marketing hosts
 * at {@link MARKETING_SITE_ID}. Run when R2 + PUBLISH_DOMAIN are configured.
 *
 * Apex and www under the publish domain are allowed here: they are not reserved
 * customer labels (`app` is). `normalizeHostname` still refuses them as
 * *customer* custom domains; this path is operator-only.
 */

import { renderPageHtml } from "@/lib/page/render";
import { putHost, putSiteAsset, putSitePage, r2Configured } from "@/lib/publish/r2";
import { marketingPages } from "./pages";
import { MARKETING_SITE_ID, marketingHostnames } from "./site";

export async function publishMarketingSite(): Promise<{ uploaded: number; hosts: string[] }> {
  if (!r2Configured()) throw new Error("Publishing storage is not configured");
  let uploaded = 0;
  for (const page of marketingPages()) {
    const { html, csp, assets } = renderPageHtml(page, "publish");
    await putSitePage(MARKETING_SITE_ID, page.path, html, csp);
    uploaded += 1;
    for (const asset of assets) {
      await putSiteAsset(MARKETING_SITE_ID, asset.path, asset.body, asset.contentType);
      uploaded += 1;
    }
  }
  const hosts = marketingHostnames().filter(
    (host) => host.includes(".") && !host.endsWith(".vercel.app") && host !== "localhost",
  );
  for (const host of hosts) {
    await putHost(host, MARKETING_SITE_ID);
  }
  return { uploaded, hosts };
}
