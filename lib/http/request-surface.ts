import { headers } from "next/headers";
import { appOrigin, hostnameFrom, LIBRARY_PATH, surfaceForHostname, type Surface } from "./hosts";

/**
 * The surface the proxy already chose for this request. Marketing pages use it
 * only to pick a link, never a session. Falls back to the Host header when the
 * proxy did not run (a prefetch).
 */
export async function requestSurface(): Promise<Surface> {
  const headerList = await headers();
  const marked = headerList.get("x-pagefirst-surface");
  if (marked === "marketing" || marked === "app" || marked === "unified") return marked;
  const host = headerList.get("host") ?? "";
  return surfaceForHostname(hostnameFrom(host.split(",")[0] ?? ""));
}

/** Where "Pages" and the editor logo go on this request. */
export async function editorHomeHref(): Promise<string> {
  const surface = await requestSurface();
  return surface === "app" ? "/" : LIBRARY_PATH;
}

/**
 * The marketing call to action. On the apex it is the app host's library.
 * On one origin it is `/library`.
 */
export async function editorCtaHref(): Promise<string> {
  const surface = await requestSurface();
  if (surface === "marketing") {
    const app = appOrigin();
    if (app) return `${app}/`;
  }
  if (surface === "app") return "/";
  return "/library";
}
