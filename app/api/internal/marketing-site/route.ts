import { NextResponse, type NextRequest } from "next/server";
import { serveMarketingSite } from "@/lib/marketing/serve";
import { surfaceForHostname } from "@/lib/http/hosts";

export const dynamic = "force-dynamic";

/**
 * Node handler that serves the published marketing tenant via the site-worker
 * pipeline. The edge proxy rewrites `/`, `/pricing`, `/docs` (and marketing
 * assets) here so the response bypasses the app layout.
 */
export async function GET(request: NextRequest) {
  const surface = surfaceForHostname(request.nextUrl.hostname);
  if (surface === "app") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const path = request.nextUrl.searchParams.get("path") || "/";
  const asset = request.nextUrl.searchParams.get("asset");
  const target = new URL(request.url);
  target.pathname = asset ? decodeURIComponent(asset) : path;
  target.search = "";
  const response = await serveMarketingSite(new Request(target, { method: "GET", headers: request.headers }));
  if (!response) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return response;
}
