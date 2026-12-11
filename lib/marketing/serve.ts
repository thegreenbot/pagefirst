/**
 * Serve the dogfooded marketing tenant through the same site-worker path
 * customer sites use. Local/preview use the in-memory bucket; production can
 * point the apex at the Worker once `hosts/pagefirst.io` is written.
 */

import { handleSiteRequest } from "@/lib/publish/site-worker";
import { marketingWorkerEnv } from "./bucket";
import { isMarketingHostname, isMarketingSitePath } from "./site";

export async function serveMarketingSite(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (!isMarketingSitePath(url.pathname)) return null;
  if (!isMarketingHostname(url.hostname)) return null;
  // Assets are shared with the editor on one origin; only claim content-addressed
  // marketing files. Unknown asset keys fall through to Next.
  if (url.pathname.startsWith("/assets/")) {
    const env = marketingWorkerEnv(process.env, url.hostname);
    const response = await handleSiteRequest(request, env);
    if (response.status === 404) return null;
    return response;
  }
  return handleSiteRequest(request, marketingWorkerEnv(process.env, url.hostname));
}
