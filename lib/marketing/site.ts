/**
 * The Pagefirst marketing site is the first dogfooded tenant (#301 / #309):
 * authored as normal pages, published through the site pipeline, and resolved
 * by hostname the same way customer sites are (`hosts/<hostname>` → siteId).
 *
 * Production apex (`pagefirst.io` / `www`) maps here. Localhost and
 * `*.vercel.app` also map here so one-origin previews and `dev:mock` serve the
 * published marketing snapshot at `/`, `/pricing`, and `/docs`.
 */

import { hostnameFrom, marketingOrigin, type HostEnv } from "@/lib/http/hosts";

/** Stable site id for the platform marketing tenant. */
export const MARKETING_SITE_ID = "site_pagefirst";

/** Paths published as marketing pages (privacy/terms stay Next for OAuth legal URLs). */
export const MARKETING_PAGE_PATHS = ["/", "/pricing", "/docs"] as const;

export type MarketingPagePath = (typeof MARKETING_PAGE_PATHS)[number];

export function isMarketingPagePath(pathname: string): boolean {
  return (MARKETING_PAGE_PATHS as readonly string[]).includes(pathname);
}

/** True when this request path is a published marketing page or one of its assets. */
export function isMarketingSitePath(pathname: string): boolean {
  if (isMarketingPagePath(pathname)) return true;
  return pathname.startsWith("/assets/pf/") || pathname.startsWith("/assets/img/");
}

function isOneOriginHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host.endsWith(".vercel.app");
}

/**
 * Hostnames that resolve to the marketing site. Includes the configured
 * marketing origin, its www sibling, and single-host deploys (loopback / preview).
 */
export function marketingHostnames(env: HostEnv = process.env, requestHostname?: string): string[] {
  const hosts = new Set<string>();
  const marketing = marketingOrigin(env);
  if (marketing) {
    const host = hostnameFrom(new URL(marketing).hostname);
    if (host) {
      hosts.add(host);
      hosts.add(`www.${host}`);
    }
  }
  hosts.add("127.0.0.1");
  hosts.add("localhost");
  if (requestHostname) {
    const host = hostnameFrom(requestHostname);
    if (host && isOneOriginHost(host)) hosts.add(host);
  }
  return [...hosts];
}

/** True when this hostname should serve the marketing tenant for marketing paths. */
export function isMarketingHostname(hostname: string, env: HostEnv = process.env): boolean {
  const host = hostnameFrom(hostname);
  if (!host) return false;
  if (isOneOriginHost(host)) return true;
  const marketing = marketingOrigin(env);
  if (!marketing) return false;
  const mHost = hostnameFrom(new URL(marketing).hostname);
  return host === mHost || host === `www.${mHost}`;
}
