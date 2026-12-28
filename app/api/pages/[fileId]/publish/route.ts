import { NextResponse } from "next/server";
import { callerKey, checkRateLimit, editorSignInRequired, sameOrigin, tooManyRequests, withRateLimit } from "@/lib/guard";
import { isSafeId } from "@/lib/page/types";
import { publish, ServiceError, unpublishPage, type PublishResponse } from "@/lib/service";
import { getEditorSession } from "@/lib/session";
import { sessionContext } from "@/lib/store";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
): Promise<NextResponse<PublishResponse | { error: string }>> {
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  const { fileId } = await context.params;
  if (!isSafeId(fileId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  if (session.kind === "sample" && !sameOrigin(request)) return editorSignInRequired();
  let ctx;
  try {
    ctx = await sessionContext(request, session);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
  const limit = await checkRateLimit("publish", callerKey(ctx.source.accessToken, request, ctx.actor.sub), 6);
  if (!limit.ok) {
    await auditRequest(request, { event: "request.denied", outcome: "denied", fileId, status: 429, errorCode: "rate_limited:publish" });
    return tooManyRequests("Too many publish requests. Wait a minute.", limit);
  }

  let wantsPublic = false;
  try {
    const incoming = await request.json();
    wantsPublic =
      typeof incoming === "object" &&
      incoming !== null &&
      (incoming as { public?: unknown }).public === true;
  } catch {
    wantsPublic = false;
  }

  try {
    const { response, audit } = await publish(ctx, fileId, { public: wantsPublic });
    await auditRequest(request, {
      event: "page.publish",
      outcome: audit.outcome,
      fileId,
      resultRevisionId: audit.resultRevisionId,
      status: 200,
      errorCode: audit.errorCode,
      siteId: audit.siteId,
      pagePath: audit.pagePath,
    });
    return withRateLimit(NextResponse.json(response), limit);
  } catch (error) {
    if (error instanceof ServiceError) {
      const message = error.code === "not_found" ? "Page not found" : error.message;
      return NextResponse.json({ error: message }, { status: error.status });
    }
    throw error;
  }
}

/** Takes the page off the public site. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
): Promise<NextResponse<{ ok: true; removed: boolean } | { error: string }>> {
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  const { fileId } = await context.params;
  if (!isSafeId(fileId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-site request refused." }, { status: 403 });
  let ctx;
  try {
    ctx = await sessionContext(request, session);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
  const limit = await checkRateLimit("publish", callerKey(ctx.source.accessToken, request, ctx.actor.sub), 6);
  if (!limit.ok) return tooManyRequests("Too many requests. Wait a minute.", limit);
  try {
    const result = await unpublishPage(ctx, fileId);
    await auditRequest(request, { event: "page.unpublish", outcome: "ok", fileId, status: 200 });
    return withRateLimit(NextResponse.json(result), limit);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
