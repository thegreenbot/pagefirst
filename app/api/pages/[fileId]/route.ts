import { NextResponse } from "next/server";
import { editorSignInRequired } from "@/lib/guard";
import { isSafeId, type PagePayload } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { getEditorSession } from "@/lib/session";
import { getPage, sessionContext } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
): Promise<NextResponse<PagePayload | { error: string }>> {
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  const { fileId } = await context.params;
  if (!isSafeId(fileId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  try {
    await sessionContext(request, session);
    const payload = await getPage(fileId, session);
    if (!payload) return NextResponse.json({ error: "Page not found" }, { status: 404 });
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
