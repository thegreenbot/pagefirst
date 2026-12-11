import { NextResponse, type NextRequest } from "next/server";
import { decideHostRoute } from "@/lib/http/host-routing";
import { checkMutation } from "@/lib/http/csrf";
import { appContentSecurityPolicy, createNonce } from "@/lib/http/headers";
import { isMarketingPagePath, isMarketingSitePath } from "@/lib/marketing/site";

const ROBOTS = "noindex, nofollow";

/**
 * Host split (#301), then the same API and CSP checks as before.
 * Marketing and the editor share this deployment. Localhost and `*.vercel.app`
 * are one origin, so this function does not redirect them at another host.
 *
 * Marketing home/pricing/docs are the dogfooded published tenant: rewrite to the
 * Node handler that serves them through the site-worker path.
 */
export function proxy(request: NextRequest) {
  const decision = decideHostRoute({
    hostname: request.nextUrl.hostname,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    requestOrigin: request.nextUrl.origin,
  });
  if (decision.kind === "redirect") {
    return NextResponse.redirect(decision.location, decision.status);
  }

  const { pathname } = request.nextUrl;
  const surfaceHeader = decision.surface;

  if (surfaceHeader !== "app" && isMarketingSitePath(pathname) && (isMarketingPagePath(pathname) || pathname.startsWith("/assets/"))) {
    const rewrite = request.nextUrl.clone();
    rewrite.pathname = "/api/internal/marketing-site";
    rewrite.search = "";
    rewrite.searchParams.set("path", isMarketingPagePath(pathname) ? pathname : "/");
    if (pathname.startsWith("/assets/")) rewrite.searchParams.set("asset", pathname);
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-pagefirst-surface", surfaceHeader);
    return NextResponse.rewrite(rewrite, { request: { headers: requestHeaders } });
  }

  if (pathname.startsWith("/api/")) {
    const verdict = checkMutation(request, pathname);
    const requestId = request.headers.get("x-vercel-id") || crypto.randomUUID();
    if (!verdict.ok) {
      console.warn(JSON.stringify({ level: "warn", type: "request_denied", requestId, path: pathname, status: verdict.status }));
      return NextResponse.json(
        { error: verdict.error },
        { status: verdict.status, headers: { "x-request-id": requestId, ...(decision.robots ? { "X-Robots-Tag": ROBOTS } : {}) } },
      );
    }
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-request-id", requestId);
    requestHeaders.set("x-pagefirst-surface", surfaceHeader);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("x-request-id", requestId);
    if (decision.robots) response.headers.set("X-Robots-Tag", ROBOTS);
    return response;
  }

  // Published previews set their own policy. Still noindex them on the app host.
  if (pathname.startsWith("/published")) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-pagefirst-surface", surfaceHeader);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    if (decision.robots) response.headers.set("X-Robots-Tag", ROBOTS);
    return response;
  }

  const nonce = createNonce();
  const policy = appContentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-pagefirst-surface", surfaceHeader);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  if (decision.robots) response.headers.set("X-Robots-Tag", ROBOTS);
  return response;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/published/:path*",
    // Pages only: skip static assets. Published previews are matched above and keep their own policy.
    {
      source: "/((?!api/|_next/static|_next/image|favicon.ico|published/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
