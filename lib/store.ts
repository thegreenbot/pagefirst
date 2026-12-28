import { randomUUID } from "node:crypto";
import { requestIdFrom } from "@/lib/audit";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { googleContentProvider } from "@/lib/google/content-provider";
import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import type { CommitResult, Library, Op, PagePayload } from "@/lib/page/types";
import * as service from "@/lib/service";
import { ServiceError, type ServiceContext } from "@/lib/service";
import { EDITOR_SIGN_IN_REQUIRED, getEditorAccessToken, getEditorSession, type EditorSession } from "@/lib/session";

/**
 * The browser adapter for the page service (#11): resolves the signed-in user
 * from the session cookie into an explicit context, then calls lib/service.
 * The REST API, MCP server and background jobs build their own contexts.
 */
export async function sessionContext(request?: Request, session?: EditorSession): Promise<ServiceContext> {
  const identity = session ?? await getEditorSession();
  if (!identity) throw new ServiceError("unauthenticated", EDITOR_SIGN_IN_REQUIRED);
  const ctx: ServiceContext = {
    actor: { sub: identity.sub, client: "ui" },
    source: {
      provider: GOOGLE_PROVIDER,
      accessToken: await getEditorAccessToken(identity),
      // The mock Docs backend, so a signed-in dev-mock request is not sample mode (#263).
      ...(devMockEnabled() ? { adapter: googleContentProvider(devMockDocs().client()) } : {}),
    },
    requestId: request ? requestIdFrom(request) : randomUUID(),
  };
  if (request) await service.applySiteHeader(ctx, request);
  return ctx;
}

export async function isSampleMode(): Promise<boolean> {
  return service.isSampleContext(await sessionContext());
}

export async function listPages(session?: EditorSession): Promise<Library> {
  return service.listPages(await sessionContext(undefined, session));
}

export async function getPage(fileId: string, session?: EditorSession): Promise<PagePayload | null> {
  return service.getPage(await sessionContext(undefined, session), fileId);
}

export async function createPage(title: string, session?: EditorSession, siteId?: string): Promise<PagePayload> {
  const ctx = await sessionContext(undefined, session);
  if (siteId) ctx.siteId = siteId;
  return service.createPage(ctx, title);
}

export async function commitPage(fileId: string, baseRevisionId: string, ops: Op[], ctx: ServiceContext): Promise<CommitResult> {
  try {
    return await service.commit(ctx, fileId, baseRevisionId, ops);
  } catch (err) {
    if (err instanceof ServiceError) return { ok: false, status: err.status, code: err.code, error: err.message };
    throw err;
  }
}

