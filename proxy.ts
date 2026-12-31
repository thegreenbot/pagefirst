import { NextResponse, type NextRequest } from "next/server";
import { checkMutation } from "@/lib/http/csrf";
import { appContentSecurityPolicy, createNonce } from "@/lib/http/headers";
import { normalizePath } from "@/lib/http/hosts";
import { oneDriveSpikeEnabled, spikeSharePointOrigin } from "@/lib/onedrive/spike-config";

const ROBOTS = "noindex, nofollow";

/**
 * Standalone app proxy: legacy `/library` redirects to `/`, API routes run
 * CSRF checks and get request ids, and every response carries `noindex, nofollow`
 * plus a per-request CSP nonce on app pages.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (normalizePath(pathname) === "/library") {
    const response = NextResponse.redirect(new URL(`/${request.nextUrl.search}`, request.nextUrl.origin), 308);
    response.headers.set("X-Robots-Tag", ROBOTS);
    return response;
  }

  if (pathname.startsWith("/api/")) {
    const verdict = checkMutation(request, pathname);
    const requestId = request.headers.get("x-vercel-id") || crypto.randomUUID();
    if (!verdict.ok) {
      console.warn(JSON.stringify({ level: "warn", type: "request_denied", requestId, path: pathname, status: verdict.status }));
      return NextResponse.json(
        { error: verdict.error },
        { status: verdict.status, headers: { "x-request-id": requestId, "X-Robots-Tag": ROBOTS } },
      );
    }
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-request-id", requestId);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("x-request-id", requestId);
    response.headers.set("X-Robots-Tag", ROBOTS);
    return response;
  }

  // Published previews set their own policy. Still noindex them on the app host.
  if (pathname.startsWith("/published")) {
    const response = NextResponse.next();
    response.headers.set("X-Robots-Tag", ROBOTS);
    return response;
  }

  const nonce = createNonce();
  const isSpikeRoute = pathname === "/onedrive-spike" || pathname.startsWith("/onedrive-spike/");
  const oneDriveSpike = isSpikeRoute && oneDriveSpikeEnabled() ? { sharePointOrigin: spikeSharePointOrigin() } : null;
  const policy = appContentSecurityPolicy(nonce, {
    dev: process.env.NODE_ENV === "development",
    oneDriveSpike,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Robots-Tag", ROBOTS);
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
