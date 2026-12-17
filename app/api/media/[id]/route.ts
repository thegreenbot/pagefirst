import { NextResponse } from "next/server";
import { mediaOwnerKey, readMedia } from "@/lib/media";
import { isMediaId } from "@/lib/page/types";
import { databaseConfigured } from "@/lib/db/client";
import { googleConfigured } from "@/lib/google/config";
import { verifyMediaToken } from "@/lib/media-token";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!isMediaId(id)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  // Hosted media belongs to an account: only its owner, signed in, can read it.
  let viewer: string | undefined;
  let viewerSigned = false;
  if (databaseConfigured() && googleConfigured()) {
    // Google's Docs fetcher has no cookie: a short-lived signed token stands in for the session (#353).
    const token = new URL(request.url).searchParams.get("mt");
    const signed = token ? verifyMediaToken(id, token) : null;
    if (signed) {
      viewer = signed;
      viewerSigned = true;
    } else {
      const sub = await getSessionSub();
      if (!sub) return NextResponse.json({ error: "Media not found" }, { status: 404 });
      viewer = mediaOwnerKey(sub);
    }
  }
  const media = await readMedia(id, viewer);
  if (!media) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const headers: Record<string, string> = {
    "Content-Type": media.mime,
    "Cache-Control": viewerSigned ? "private, no-store" : "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    // Opened directly, the file downloads instead of rendering as a page.
    // <img> tags ignore this header, so the editor and previews still show it.
    "Content-Disposition": `attachment; filename="${id}"`,
    "Content-Security-Policy": "default-src 'none'; script-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };

  return new NextResponse(Buffer.from(media.bytes), { headers });
}
