import { NextResponse, type NextRequest } from "next/server";
import { surfaceForHostname } from "@/lib/http/hosts";
import { serveMarketingSite } from "@/lib/marketing/serve";
import { previewAssetResponse } from "@/lib/publish/preview-response";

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
  if (response) return response;
  // One origin shares /assets with editor previews. A miss in the marketing
  // bucket must reach those handlers, not 404 the published page's images.
  const preview = editorPreviewAsset(asset);
  if (preview) return previewAssetResponse(preview);
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}

/** Same names the /assets/img and /assets/pf routes accept. */
function editorPreviewAsset(asset: string | null): string | null {
  if (!asset) return null;
  const file = asset.replace(/^\/+/, "");
  if (/^assets\/img\/[a-f0-9]{16}-\d{1,4}\.(?:avif|webp)$/.test(file)) return file;
  if (/^assets\/pf\/[a-f0-9]{16}\.(?:css|js|woff2)$/.test(file)) return file;
  return null;
}
