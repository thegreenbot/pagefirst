import { NextResponse } from "next/server";
import { mediaOwnerKey, readMedia } from "@/lib/media";
import { isMediaId } from "@/lib/page/types";
import { databaseConfigured } from "@/lib/db/client";
import { googleConfigured } from "@/lib/google/config";
import { getSessionSub } from "@/lib/session";
import { verifyMediaToken } from "@/lib/media-token";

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
  if (databaseConfigured() && googleConfigured()) {
    // Google fetches live-commit images without a cookie: a short-lived signed token stands in.
    const tokenOwner = verifyMediaToken(id, new URL(request.url).searchParams);
    if (tokenOwner) {
      viewer = tokenOwner;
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
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    // Opened directly, the file downloads instead of rendering as a page.
    // <img> tags ignore this header, so the editor and previews still show it.
    "Content-Disposition": `attachment; filename="${id}"`,
    "Content-Security-Policy": "default-src 'none'; script-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };

  return new NextResponse(Buffer.from(media.bytes), { headers });
}
