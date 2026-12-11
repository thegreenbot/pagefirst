/**
 * Where a request goes (#301). Pure, so the proxy and the tests share it.
 *
 * Split hosts (production): the apex serves the dogfooded marketing site
 * (`/`, `/pricing`, `/docs` via the site-worker path) plus `/privacy` and
 * `/terms`. Every other path 308s to the same path on the app host. Marketing
 * paths on the app host 308 back to the apex. The app host's `/` is the page
 * library, so it is not sent to the apex. `/?google=…` (OAuth failure) is
 * sent to that library.
 *
 * One host (local, `dev:mock`, `*.vercel.app`, or no split configured):
 * nothing redirects across hosts. `/` is the published marketing site and the
 * library is `/library`, which is the single-host stand-in for the app host's `/`.
 */

import {
  appOrigin,
  editorHomePath,
  hostnameFrom,
  marketingOrigin,
  normalizePath,
  pathKind,
  surfaceForHostname,
  type HostEnv,
  type Surface,
} from "./hosts";

export type HostDecision =
  | { kind: "continue"; surface: Surface; robots: boolean }
  | { kind: "redirect"; location: string; status: 308 };

export type HostRequest = {
  hostname: string;
  pathname: string;
  /** `nextUrl.search`, including the leading `?`, or empty. */
  search: string;
  /** The request's own origin, used when the deploy is a single host. */
  requestOrigin: string;
  env?: HostEnv;
};

function hasGoogleQuery(search: string): boolean {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).has("google");
}

function join(origin: string, pathname: string, search: string): string {
  return `${origin}${pathname}${search}`;
}

function robotsFor(surface: Surface, pathname: string): boolean {
  if (surface === "app") return true;
  if (surface === "unified" && pathKind(pathname) === "editor") return true;
  return false;
}

export function decideHostRoute(request: HostRequest): HostDecision {
  const env = request.env ?? process.env;
  const hostname = hostnameFrom(request.hostname);
  const pathname = normalizePath(request.pathname);
  const search = request.search ?? "";
  const surface = surfaceForHostname(hostname, env);
  const kind = pathKind(pathname);
  const app = appOrigin(env);
  const marketing = marketingOrigin(env);

  if (surface === "marketing" && app && marketing) {
    const canonicalHost = new URL(marketing).hostname;
    const onWww = hostname === `www.${canonicalHost}`;
    if (pathname === "/" && hasGoogleQuery(search)) {
      return { kind: "redirect", location: join(app, "/", search), status: 308 };
    }
    if (pathname === "/library") {
      return { kind: "redirect", location: join(app, "/", search), status: 308 };
    }
    if (kind === "editor") {
      return { kind: "redirect", location: join(app, pathname, search), status: 308 };
    }
    if (onWww) {
      return { kind: "redirect", location: join(marketing, pathname, search), status: 308 };
    }
    return { kind: "continue", surface, robots: false };
  }

  if (surface === "app" && app && marketing) {
    if (pathname === "/library") {
      return { kind: "redirect", location: join(app, "/", search), status: 308 };
    }
    if (kind === "marketing" && pathname !== "/") {
      return { kind: "redirect", location: join(marketing, pathname, search), status: 308 };
    }
    return { kind: "continue", surface, robots: true };
  }

  // Single origin. OAuth errors land on the library, not the marketing page.
  if (pathname === "/" && hasGoogleQuery(search)) {
    return { kind: "redirect", location: join(request.requestOrigin, editorHomePath(hostname, env), search), status: 308 };
  }
  return { kind: "continue", surface, robots: robotsFor(surface, pathname) };
}
