/**
 * Host split for the hosted product (#301).
 *
 * One Vercel project serves both hosts. `APP_URL` is the editor
 * (`https://app.pagefirst.io`). `MARKETING_URL` is the public site
 * (`https://pagefirst.io`). When those hosts differ, the proxy sends each
 * path to the host that owns it. Local dev, `npm run dev:mock`, and
 * `*.vercel.app` previews stay on one origin: marketing at `/`, the library
 * at `/library`, and the same editor paths as production (`/edit/…`).
 *
 * Session cookies stay host-only (`__Host-pf_session` on https). Marketing
 * pages never read them. When `APP_URL` is exactly `https://app.pagefirst.io`
 * and `MARKETING_URL` is unset, the marketing origin defaults to
 * `https://pagefirst.io`.
 */

export type Surface = "marketing" | "app" | "unified";

export type HostEnv = {
  APP_URL?: string;
  MARKETING_URL?: string;
  PUBLISH_DOMAIN?: string;
  RESERVED_DOMAINS?: string;
  RESERVED_LABELS?: string;
  [key: string]: string | undefined;
};

export const HOSTED_APP_HOST = "app.pagefirst.io";
export const HOSTED_MARKETING_ORIGIN = "https://pagefirst.io";

/** Editor library on a single-host deploy (local, preview, self-host without a split). */
export const LIBRARY_PATH = "/library";

const MARKETING_EXACT = new Set(["/", "/pricing", "/docs", "/privacy", "/terms"]);
const SHARED_EXACT = new Set([
  "/favicon.ico",
  "/icon.png",
  "/apple-icon.png",
  "/robots.txt",
  "/sitemap.xml",
]);
const SHARED_PREFIXES = ["/_next/", "/_vercel/", "/brand/", "/assets/"];

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

export function hostnameFrom(host: string): string {
  const value = host.trim().toLowerCase().replace(/\.$/, "");
  if (!value) return "";
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end === -1 ? value : value.slice(1, end);
  }
  return (value.split(":")[0] ?? "").toLowerCase();
}

/** An http(s) origin with no path, or null when the value is blank or not a URL. */
export function originFromEnv(value: string | undefined): string | null {
  const trimmed = value?.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function appOrigin(env: HostEnv = process.env): string | null {
  return originFromEnv(env.APP_URL);
}

/**
 * The public marketing origin. Explicit `MARKETING_URL` wins. The hosted app
 * host implies `https://pagefirst.io`. Otherwise there is no separate marketing host.
 */
export function marketingOrigin(env: HostEnv = process.env): string | null {
  const set = originFromEnv(env.MARKETING_URL);
  if (set) return set;
  const app = appOrigin(env);
  if (app && new URL(app).hostname === HOSTED_APP_HOST) return HOSTED_MARKETING_ORIGIN;
  return null;
}

/** Origin used in canonical URLs: marketing, else the single app host, else the hosted apex. */
export function canonicalOrigin(env: HostEnv = process.env): string {
  return marketingOrigin(env) ?? appOrigin(env) ?? HOSTED_MARKETING_ORIGIN;
}

export function canonicalUrl(path: string, env: HostEnv = process.env): string {
  const origin = canonicalOrigin(env);
  return path === "/" ? `${origin}/` : `${origin}${path}`;
}

/** True when marketing and the editor are configured as two different hosts. */
export function hostSplitConfigured(env: HostEnv = process.env): boolean {
  const app = appOrigin(env);
  const marketing = marketingOrigin(env);
  if (!app || !marketing) return false;
  return new URL(app).hostname !== new URL(marketing).hostname;
}

export function isSingleHostDeploy(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return LOOPBACK.has(host) || host.endsWith(".vercel.app");
}

export function surfaceForHostname(hostname: string, env: HostEnv = process.env): Surface {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  // One hostname must serve both surfaces. A preview must not redirect at the production hosts.
  if (isSingleHostDeploy(host) || !hostSplitConfigured(env)) return "unified";
  const appHost = new URL(appOrigin(env)!).hostname;
  const marketingHost = new URL(marketingOrigin(env)!).hostname;
  if (host === appHost) return "app";
  if (host === marketingHost || host === `www.${marketingHost}`) return "marketing";
  return "unified";
}

export type PathKind = "marketing" | "shared" | "editor";

export function pathKind(pathname: string): PathKind {
  const path = normalizePath(pathname);
  if (MARKETING_EXACT.has(path)) return "marketing";
  if (SHARED_EXACT.has(path) || SHARED_PREFIXES.some((prefix) => path.startsWith(prefix))) return "shared";
  return "editor";
}

export function normalizePath(pathname: string): string {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) return "/";
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "") || "/";
  return pathname;
}

/** Public path of the editor library on this host. The app host's library is `/`. */
export function editorHomePath(hostname: string, env: HostEnv = process.env): string {
  return surfaceForHostname(hostname, env) === "app" ? "/" : LIBRARY_PATH;
}

export function editorEntryUrl(origin: string, google?: string, env: HostEnv = process.env): URL {
  const url = new URL(editorHomePath(new URL(origin).hostname, env), origin);
  if (google) url.searchParams.set("google", google);
  return url;
}
