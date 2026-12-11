/**
 * Builds an in-memory R2 bucket for the marketing site: host records plus
 * rendered HTML/assets from {@link marketingPages}. Used by local/preview
 * serving and by tests. Production uses the real R2 `hosts/` + `sites/` keys
 * written by {@link publishMarketingSite}.
 */

import { renderPageHtml } from "@/lib/page/render";
import { siteObjectKey } from "@/lib/publish/r2";
import {
  type R2BucketLike,
  type R2ObjectBody,
  type SiteWorkerEnv,
} from "@/lib/publish/site-worker";
import { marketingPages } from "./pages";
import type { HostEnv } from "@/lib/http/hosts";
import { MARKETING_SITE_ID, marketingHostnames } from "./site";

export type MarketingFile = {
  body: string | Uint8Array;
  contentType?: string;
  csp?: string;
};

/** Renders every marketing page into bucket keys under the platform site id. */
export function buildMarketingFiles(): Record<string, MarketingFile> {
  const files: Record<string, MarketingFile> = {};
  for (const page of marketingPages()) {
    const { html, csp, assets } = renderPageHtml(page, "publish");
    const key = siteObjectKey(MARKETING_SITE_ID, page.path);
    files[key] = { body: html, contentType: "text/html; charset=utf-8", csp };
    for (const asset of assets) {
      const assetKey = `sites/${MARKETING_SITE_ID}/${asset.path}`;
      files[assetKey] = { body: asset.body, contentType: asset.contentType };
    }
  }
  return files;
}

/** Host map keys for the marketing site (apex, www, loopback, optional request host). */
export function buildMarketingHostFiles(env: HostEnv = process.env, requestHostname?: string): Record<string, MarketingFile> {
  const files: Record<string, MarketingFile> = {};
  for (const host of marketingHostnames(env, requestHostname)) {
    if (host.endsWith(".vercel.app")) continue; // bound per-request instead
    files[`hosts/${host}`] = { body: MARKETING_SITE_ID, contentType: "text/plain; charset=utf-8" };
  }
  return files;
}

export function memoryBucket(files: Record<string, MarketingFile>): R2BucketLike {
  return {
    async get(key: string): Promise<R2ObjectBody | null> {
      const file = files[key];
      if (!file) return null;
      const bodyText = typeof file.body === "string" ? file.body : Buffer.from(file.body).toString("utf8");
      const bodyInit: BodyInit = typeof file.body === "string" ? file.body : Buffer.from(file.body);
      const size = typeof file.body === "string" ? file.body.length : file.body.byteLength;
      return {
        body: new Response(bodyInit).body,
        httpEtag: `"${key.length}-${size}"`,
        httpMetadata: file.contentType ? { contentType: file.contentType } : undefined,
        customMetadata: file.csp ? { csp: file.csp } : undefined,
        text: async () => bodyText,
      };
    },
  };
}

let cached: { files: Record<string, MarketingFile>; env: SiteWorkerEnv } | null = null;

/** Lazily materialize the marketing bucket once per process (Node / route handlers). */
export function marketingWorkerEnv(env: HostEnv = process.env, requestHostname?: string): SiteWorkerEnv {
  if (!cached) {
    cached = { files: { ...buildMarketingHostFiles(env), ...buildMarketingFiles() }, env: { SITES: memoryBucket({}) } };
    cached.env = { SITES: memoryBucket(cached.files) };
  }
  // Bind this request's host (preview hostname) without rebuilding pages.
  if (requestHostname) {
    const host = requestHostname.toLowerCase().replace(/\.$/, "");
    if (host && (host.endsWith(".vercel.app") || !cached.files[`hosts/${host}`])) {
      const files = { ...cached.files, [`hosts/${host}`]: { body: MARKETING_SITE_ID, contentType: "text/plain; charset=utf-8" } };
      return { SITES: memoryBucket(files) };
    }
  }
  return cached.env;
}

/** Drop the process cache (tests / after a mock republish). */
export function resetMarketingBucket(): void {
  cached = null;
}
