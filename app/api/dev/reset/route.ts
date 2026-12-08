import { NextResponse, type NextRequest } from "next/server";
import { panelSnapshot } from "@/lib/dev/panel";
import { devMockEnabled } from "@/lib/dev/mode";
import { editorEntryUrl } from "@/lib/http/hosts";
import { resetDevMock } from "@/lib/dev/reset";

/**
 * Clears the in-memory mock Docs, site theme, presentation and panel faults (#263, #267).
 * Absent unless dev-mock is on, so a hosted instance has no such route.
 * The redirect keeps the request host and lands on the editor library: the dev
 * server listens on 127.0.0.1, and Next rewrites that to localhost, which is a
 * different address when it is IPv6. On one origin the library is `/library`.
 * `?format=json` or `Accept: application/json` returns the panel snapshot (seed library restored, #264).
 */
export async function POST(request: NextRequest) {
  if (!devMockEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  resetDevMock();
  const wantsJson =
    request.nextUrl.searchParams.get("format") === "json" ||
    (request.headers.get("accept") ?? "").includes("application/json");
  if (wantsJson) {
    return NextResponse.json(panelSnapshot(), { headers: { "cache-control": "no-store" } });
  }
  const host = request.headers.get("host") ?? request.nextUrl.host;
  const proto = request.nextUrl.protocol || "http:";
  return NextResponse.redirect(editorEntryUrl(`${proto}//${host}`), 303);
}
