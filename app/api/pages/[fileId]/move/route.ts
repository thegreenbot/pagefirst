import { NextResponse } from "next/server";
import { auditRequest } from "@/lib/audit-request";
import { editorSignInRequired } from "@/lib/guard";
import { readTextCapped } from "@/lib/http/body";
import { isSafeId } from "@/lib/page/types";
import { movePage, ServiceError } from "@/lib/service";
import { getEditorSession } from "@/lib/session";
import { sessionContext } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Moves a page to another Drive folder of the site: `{ folderId }` (#410). */
export async function POST(request: Request, context: { params: Promise<{ fileId: string }> }) {
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  const { fileId } = await context.params;
  if (!isSafeId(fileId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const read = await readTextCapped(request, 2048);
  if (!read.ok) return NextResponse.json({ error: "Request is too large" }, { status: 413 });
  let folderId: unknown;
  try {
    folderId = (JSON.parse(read.text) as { folderId?: unknown }).folderId;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof folderId !== "string") return NextResponse.json({ error: "folderId is required" }, { status: 400 });
  try {
    await movePage(await sessionContext(request, session), fileId, folderId);
    await auditRequest(request, { event: "page.move", outcome: "ok", fileId, status: 200 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
