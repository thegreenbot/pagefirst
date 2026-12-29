import { NextResponse } from "next/server";
import { callerKey, checkRateLimit, editorSignInRequired, tooManyRequests } from "@/lib/guard";
import { isSafeId } from "@/lib/page/types";
import { getEditorSession } from "@/lib/session";
import { ServiceError } from "@/lib/service/context";
import { sessionContext } from "@/lib/store";
import { PlanError } from "@/lib/tenant/plans";
import type { ServiceContext } from "@/lib/service/context";

export async function dataTableSession(request: Request, fileId: string, action: string, limit: number): Promise<
  | { ok: true; ctx: ServiceContext }
  | { ok: false; response: NextResponse }
> {
  const session = await getEditorSession();
  if (!session) return { ok: false, response: editorSignInRequired() };
  if (!isSafeId(fileId)) return { ok: false, response: NextResponse.json({ error: "Invalid id" }, { status: 400 }) };
  let ctx: ServiceContext;
  try {
    ctx = await sessionContext(request, session);
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, response: NextResponse.json({ error: error.message }, { status: error.status }) };
    throw error;
  }
  const verdict = await checkRateLimit(action, callerKey(ctx.source.accessToken, request, ctx.actor.sub), limit);
  if (!verdict.ok) return { ok: false, response: tooManyRequests("Too many table requests. Wait a moment and try again.", verdict) };
  return { ok: true, ctx };
}

export function dataTableError(error: unknown): NextResponse {
  if (error instanceof PlanError) {
    return NextResponse.json({ error: error.message, feature: error.feature, upgrade: true }, { status: 402 });
  }
  if (error instanceof ServiceError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  throw error;
}
