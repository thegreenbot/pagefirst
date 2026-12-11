import { NextResponse, type NextRequest } from "next/server";
import { surfaceForHostname } from "@/lib/http/hosts";
import { serveMarketingSite } from "@/lib/marketing/serve";

export const dynamic = "force-dynamic";

/**
 * Node handler that serves the published marketing tenant via the site-worker
 * pipeline. The edge proxy rewrites `/`, `/pricing`, and `/docs` here so the
 * response bypasses the app layout. Marketing assets use `/assets/*` routes.
 */
export async function GET(request: NextRequest) {
  const surface = surfaceForHostname(request.nextUrl.hostname);
  if (surface === "app") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const path = request.nextUrl.searchParams.get("path") || "/";
  const target = new URL(request.url);
  target.pathname = path;
  target.search = "";
  const response = await serveMarketingSite(new Request(target, { method: "GET", headers: request.headers }));
  if (!response) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return response;
}
