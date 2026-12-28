import { NextResponse } from "next/server";
import { readTextCapped } from "@/lib/http/body";
import { callerKey, checkRateLimit, editorSignInRequired, tooManyRequests, withRateLimit } from "@/lib/guard";
import { isSafeId, type CommitResult } from "@/lib/page/types";
import { LIMITS, validateCommitRequest } from "@/lib/page/validate";
import { getEditorSession } from "@/lib/session";
import { ServiceError } from "@/lib/service/context";
import { commitPage, sessionContext } from "@/lib/store";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";

/** Commits per caller per minute: generous for an author typing then committing. */
const COMMIT_LIMIT = 30;

export async function POST(
  request: Request,
  context: { params: Promise<{ fileId: string }> },
): Promise<NextResponse<CommitResult | { error: string; path?: string }>> {
  // The proxy has already refused cross-site and non-JSON requests.
  const session = await getEditorSession();
  if (!session) return editorSignInRequired();
  const { fileId } = await context.params;
  if (!isSafeId(fileId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  let ctx;
  try {
    ctx = await sessionContext(request, session);
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const limit = await checkRateLimit("commit", callerKey(ctx.source.accessToken, request, ctx.actor.sub), COMMIT_LIMIT);
  if (!limit.ok) {
    await auditRequest(request, { event: "request.denied", outcome: "denied", fileId, status: 429, errorCode: "rate_limited:commit" });
    return tooManyRequests("Too many saves. Wait a moment and try again.", limit);
  }

  const read = await readTextCapped(request, LIMITS.maxBodyBytes);
  if (!read.ok) {
    return NextResponse.json({ error: "Request is too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(read.text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = validateCommitRequest(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: `${parsed.path}: ${parsed.error}`, path: parsed.path }, { status: 400 });
  }
  const { baseRevisionId, ops } = parsed.value;

  const result = await commitPage(fileId, baseRevisionId, ops, ctx);
  await auditRequest(request, {
    event: "page.commit",
    outcome: result.ok ? "ok" : result.status === 409 ? "denied" : "error",
    fileId,
    baseRevisionId,
    resultRevisionId: result.ok ? result.page.revisionId : null,
    ops,
    status: result.ok ? 200 : result.status,
    errorCode: result.ok ? null : result.error,
  });
  return withRateLimit(NextResponse.json(result, { status: result.ok ? 200 : result.status }), limit);
}
