import { NextResponse, type NextRequest } from "next/server";
import { devMockEnabled } from "@/lib/dev/mode";
import { resetDevMock } from "@/lib/dev/reset";

/**
 * Clears the in-memory mock Docs, site theme and presentation (#263).
 * Absent unless dev-mock is on, so a hosted instance has no such route.
 * The redirect keeps the request host: the dev server listens on 127.0.0.1, and
 * Next rewrites that to localhost, which is a different address when it is IPv6.
 */
export async function POST(request: NextRequest) {
  if (!devMockEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  resetDevMock();
  const host = request.headers.get("host") ?? request.nextUrl.host;
  const proto = request.nextUrl.protocol || "http:";
  return NextResponse.redirect(`${proto}//${host}/`, 303);
}
