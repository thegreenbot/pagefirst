import { NextResponse } from "next/server";
import { editorSignInRequired } from "@/lib/guard";
import { ServiceError } from "@/lib/service/context";
import { getEditorSession } from "@/lib/session";
import { listPages } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  try {
    const library = await listPages(session);
    return NextResponse.json(library);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
