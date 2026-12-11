/**
 * The Cloudflare Worker that serves every published site from one R2 bucket
 * (#94). It imports only the reserved-host check, which has no app runtime,
 * so `worker/index.ts` can still bundle it alone. Layout in the bucket:
 *
 *   hosts/<hostname>          → the siteId that hostname serves (text)
 *   canonical/<siteId>        → the custom hostname that site prefers (text); other hosts redirect to it
 *   sites/<siteId>/<file>     → that site's files, with `csp` in customMetadata
 *
 * A request maps hostname → siteId → file. Nothing a visitor sends can name
 * another site's folder: the siteId only ever comes from the hosts/ record.
 * The label `app` under PUBLISH_DOMAIN is refused: that hostname is the editor.
 */

import { isReservedCustomerHost } from "./reserved-hosts";

export type R2ObjectBody = {
  body: ReadableStream | null;
  httpEtag: string;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
  text(): Promise<string>;
};

export type R2BucketLike = {
  get(key: string): Promise<R2ObjectBody | null>;
};

export type SiteWorkerEnv = {
  SITES: R2BucketLike;
  /** When set, a reserved label under this domain (always `app`) is never a customer site. */
  PUBLISH_DOMAIN?: string;
  RESERVED_LABELS?: string;
  /** Optional Workers Rate Limiting binding: a burst guard per site, per data center. */
  BURST?: { limit(options: { key: string }): Promise<{ success: boolean }> };
};

/** Used when a file has no stored policy: no script, nothing from elsewhere but images. */
export const DEFAULT_SITE_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'self'",
  "img-src 'self' https: data:",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const SITE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const HOSTNAME = /^[a-z0-9.-]{1,253}$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const BASE_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};

function plain(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * The bucket keys to try for a URL path, in order, or null when the path is
 * not one a site can have. "/" → index.html; "/a/b" → a/b.html, a/b/index.html;
 * "/a/logo.png" → a/logo.png.
 */
export function candidateKeys(pathname: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\\") || decoded.includes("\0")) return null;
  const segments = decoded.split("/").filter((segment) => segment !== "");
  if (segments.length > 16 || !segments.every((segment) => SEGMENT.test(segment) && !segment.startsWith(".."))) return null;
  if (segments.length === 0) return ["index.html"];
  const joined = segments.join("/");
  const last = segments[segments.length - 1]!;
  if (/\.[A-Za-z0-9]{1,8}$/.test(last)) return [joined];
  return [`${joined}.html`, `${joined}/index.html`];
}

/**
 * Pages change on republish; files under assets/ are content addressed (deferred
 * CSS, island modules, image renditions), so their bytes never change.
 */
export function cacheControl(key: string): string {
  if (key.endsWith(".html")) return "public, max-age=60";
  if (key.startsWith("assets/pf/") || key.startsWith("assets/img/")) return "public, max-age=31536000, immutable";
  return "public, max-age=3600";
}

export async function siteIdFor(env: SiteWorkerEnv, hostname: string): Promise<string | null> {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!HOSTNAME.test(host)) return null;
  const record = await env.SITES.get(`hosts/${host}`);
  if (!record) return null;
  const siteId = (await record.text()).trim();
  return SITE_ID.test(siteId) ? siteId : null;
}

/** The custom hostname a site prefers, or null when it has none (or the record is malformed). */
export async function canonicalHostFor(env: SiteWorkerEnv, siteId: string): Promise<string | null> {
  const record = await env.SITES.get(`canonical/${siteId}`);
  if (!record) return null;
  const host = (await record.text()).trim().toLowerCase();
  return HOSTNAME.test(host) && host.includes(".") ? host : null;
}

/**
 * What the Worker knows about a hostname: its site, the preferred custom host,
 * whether an admin switched the site off (`blocked/<siteId>`, written by the
 * app's takedown action), and whether it is over its daily request ceiling
 * (`throttled/<siteId>`, written by the ceiling job).
 */
export type SiteRecord = { siteId: string; canonical: string | null; blocked: boolean; throttled: boolean } | null;

export async function loadSiteRecord(env: SiteWorkerEnv, hostname: string): Promise<SiteRecord> {
  const siteId = await siteIdFor(env, hostname);
  if (!siteId) return null;
  const [canonical, blocked, throttled] = await Promise.all([
    canonicalHostFor(env, siteId),
    env.SITES.get(`blocked/${siteId}`),
    env.SITES.get(`throttled/${siteId}`),
  ]);
  // Only the markers' existence matters; drain the bodies.
  if (blocked) await blocked.text();
  if (throttled) await throttled.text();
  return { siteId, canonical, blocked: !!blocked, throttled: !!throttled };
}

/** How long a hostname's record (site, canonical host, blocked flag) is remembered. A takedown takes effect within this time. */
export const RECORD_TTL_MS = 30_000;
const MAX_RECORDS = 5_000;

type CacheLike = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};

/**
 * Two layers keep R2 reads off the hot path:
 *  - `records`: hostname → site record, in the isolate's memory for RECORD_TTL_MS
 *    (unknown hostnames too, so a repeated miss is not a repeated read).
 *  - `pages`: the Cloudflare Cache API (per data center), holding served files for
 *    their Cache-Control lifetime, so a page costs one R2 read per data center per
 *    minute instead of per view. Looked up only after the record says the site is live.
 * Leave the cache out (tests, local use) and every request reads R2.
 */
export type SiteCache = {
  records: Map<string, { value: SiteRecord; expires: number }>;
  pages: CacheLike | null;
  now?: () => number;
};

export function createSiteCache(pages: CacheLike | null): SiteCache {
  return { records: new Map(), pages };
}

async function recordFor(env: SiteWorkerEnv, host: string, cache: SiteCache | undefined): Promise<SiteRecord> {
  if (!cache) return loadSiteRecord(env, host);
  const now = (cache.now ?? Date.now)();
  const hit = cache.records.get(host);
  if (hit && hit.expires > now) return hit.value;
  const value = await loadSiteRecord(env, host);
  if (cache.records.size >= MAX_RECORDS) cache.records.clear();
  cache.records.set(host, { value, expires: now + RECORD_TTL_MS });
  return value;
}

/** Speculation Rules (#63): prefetch same-site pages a visitor is about to open. */
export const SPECULATION_RULES_PATH = "/_pf/speculation-rules.json";
export const SPECULATION_RULES = JSON.stringify({
  prefetch: [{ source: "document", where: { href_matches: "/*" }, eagerness: "moderate" }],
});

/** Waits for background work when the platform provides a context; otherwise lets it run unawaited. */
export type WaitContext = { waitUntil(promise: Promise<unknown>): void };

function disabled(): Response {
  return plain(403, "This site has been disabled.");
}

/** Served while a site is over its request ceiling: no R2 reads, so a flood costs only the Worker request. */
function unavailable(): Response {
  const response = plain(503, "This site is temporarily unavailable. Please try again later.");
  response.headers.set("Retry-After", "3600");
  return response;
}

function notFound(): Response {
  const response = plain(404, "Not found");
  // Misses are cached briefly so a flood of bad paths does not become a flood of R2 reads.
  response.headers.set("Cache-Control", "public, max-age=30");
  return response;
}

export async function handleSiteRequest(request: Request, env: SiteWorkerEnv, ctx?: WaitContext, cache?: SiteCache): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const response = plain(405, "Method not allowed");
    response.headers.set("Allow", "GET, HEAD");
    return response;
  }
  const url = new URL(request.url);
  // `app.<publish domain>` is the editor on Vercel. A host record must not serve it (#301).
  if (isReservedCustomerHost(url.hostname, { PUBLISH_DOMAIN: env.PUBLISH_DOMAIN, RESERVED_LABELS: env.RESERVED_LABELS })) {
    return plain(404, "No site is published at this address.");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const record = HOSTNAME.test(host) ? await recordFor(env, host, cache) : null;
  if (!record) return plain(404, "No site is published at this address.");
  // Checked before any cached page, so a takedown wins over whatever is cached.
  if (record.blocked) return disabled();
  if (record.throttled) return unavailable();
  // A flood to one site is cut off per data center before it reaches a cached page or R2.
  if (env.BURST && !(await env.BURST.limit({ key: record.siteId })).success) {
    const response = plain(429, "Too many requests.");
    response.headers.set("Retry-After", "10");
    return response;
  }
  const { siteId, canonical } = record;
  // A site with an active custom domain lives there; its other addresses send visitors on, keeping path and query.
  if (canonical && canonical !== host) {
    const response = plain(301, "");
    response.headers.set("Location", `https://${canonical}${url.pathname}${url.search}`);
    response.headers.set("Cache-Control", "public, max-age=300");
    return response;
  }
  if (url.pathname === SPECULATION_RULES_PATH) {
    // No site file can live here: path segments must start with a letter or digit.
    return new Response(request.method === "HEAD" ? null : SPECULATION_RULES, {
      headers: {
        ...BASE_HEADERS,
        "Content-Type": "application/speculationrules+json",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }
  const keys = candidateKeys(url.pathname);
  if (!keys) return plain(404, "Not found");

  // The page cache is keyed by the GET URL without its query: a site's files never depend on it.
  const pageKey = cache?.pages ? new Request(`https://${host}${url.pathname}`) : null;
  if (pageKey && cache?.pages) {
    const hit = await cache.pages.match(pageKey);
    if (hit) return fromCache(request, hit);
  }

  for (const key of keys) {
    const object = await env.SITES.get(`sites/${siteId}/${key}`);
    if (!object) continue;
    const csp = object.customMetadata?.csp || DEFAULT_SITE_CSP;
    const headers = new Headers({
      ...BASE_HEADERS,
      "Content-Type": object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Security-Policy": `${csp}; frame-ancestors 'none'`,
      ETag: object.httpEtag,
      "Cache-Control": cacheControl(key),
    });
    if (key.endsWith(".html")) {
      headers.set("Speculation-Rules", `"${SPECULATION_RULES_PATH}"`);
      // Preloads stored at publish time; Cloudflare sends them as 103 Early Hints.
      const link = object.customMetadata?.link;
      if (link && !/[\r\n]/.test(link)) headers.set("Link", link);
    }
    if (pageKey && cache?.pages) {
      // Store a full 200 copy whatever this request asked, then answer from it like any later hit.
      const full = new Response(object.body, { headers });
      const pages = cache.pages;
      const [forCache, forVisitor] = full.body ? full.body.tee() : [null, null];
      const store = pages.put(pageKey, new Response(forCache, { headers })).catch(() => undefined);
      if (ctx) ctx.waitUntil(store);
      if (request.method === "HEAD") void forVisitor?.cancel();
      return fromCache(request, new Response(forVisitor, { headers }));
    }
    if (request.headers.get("if-none-match") === object.httpEtag) return new Response(null, { status: 304, headers });
    return new Response(request.method === "HEAD" ? null : object.body, { headers });
  }
  const miss = notFound();
  if (pageKey && cache?.pages) {
    const store = cache.pages.put(pageKey, miss.clone()).catch(() => undefined);
    if (ctx) ctx.waitUntil(store);
  }
  return miss;
}

/** Turns a stored full copy of a file into the answer to this request: 304, HEAD, or the body. */
function fromCache(request: Request, stored: Response): Response {
  const etag = stored.headers.get("etag");
  if (stored.status === 200 && etag && request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: stored.headers });
  }
  return request.method === "HEAD" ? new Response(null, { status: stored.status, headers: stored.headers }) : stored;
}

declare const caches: { default: CacheLike } | undefined;

// One cache per isolate. `caches.default` exists only on the Workers runtime.
let shared: SiteCache | undefined;

const worker = {
  fetch(request: Request, env: SiteWorkerEnv, ctx: WaitContext): Promise<Response> {
    shared ??= createSiteCache(typeof caches !== "undefined" ? caches.default : null);
    return handleSiteRequest(request, env, ctx, shared);
  },
};
export default worker;
