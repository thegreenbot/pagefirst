import { NextResponse } from "next/server";
import { auditRequest } from "@/lib/audit-request";
import { pickerOffered } from "@/lib/google/config";
import { requireGoogleWriter } from "@/lib/guard";
import { ensureSiteAssetFolder, grantSiteAssetFolder, readSiteAssetFolder, type AssetFolderStatus } from "@/lib/service/asset-folder";
import { ServiceError } from "@/lib/service/context";
import { readJsonBody, requireSite } from "@/lib/site/request";
import { sessionContext } from "@/lib/store";
import { devMockEnabled } from "@/lib/dev/mode";
import { devMockDocs } from "@/lib/dev/docs";

export const dynamic = "force-dynamic";

function statusCode(result: AssetFolderStatus): number {
  if (result.ok) return 200;
  if (result.code === "picker_handoff_required" || result.code === "root_folder_unbound" || result.code === "folder_trashed" || result.code === "folder_moved") {
    return 409;
  }
  if (result.code === "forbidden") return 403;
  if (result.code === "not_found" || result.code === "invalid_folder_id") return 404;
  if (result.code === "upstream_error") return 502;
  return 400;
}

function jsonStatus(result: AssetFolderStatus, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ...result, ...extra }, { status: statusCode(result) });
}

async function withContext(request: Request, minimum: "viewer" | "editor") {
  const site = await requireSite(request, "site-asset-folder", minimum, { explicit: true });
  if (!site.ok) return site;
  const ctx = await sessionContext(request);
  ctx.siteId = site.siteId;
  return { ok: true as const, siteId: site.siteId, ctx };
}

/** Current managed asset folder for a site. Does not create one. */
export async function GET(request: Request) {
  try {
    const ready = await withContext(request, "viewer");
    if (!ready.ok) return ready.response;
    const result = await readSiteAssetFolder(ready.ctx, ready.siteId);
    return jsonStatus(result, {
      picker: pickerOffered() ? "google" : devMockEnabled() ? "mock" : "unavailable",
      ...(devMockEnabled() ? { mockFolders: devMockDocs().listFolders() } : {}),
    });
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    throw error;
  }
}

/** Creates the managed asset folder on demand inside the site's Drive root. */
export async function POST(request: Request) {
  try {
    const ready = await withContext(request, "editor");
    if (!ready.ok) return ready.response;
    const writer = await requireGoogleWriter();
    if (!writer.ok || !writer.token) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
    const result = await ensureSiteAssetFolder(ready.ctx, ready.siteId);
    await auditRequest(request, {
      event: "site.asset_folder",
      outcome: result.ok ? "ok" : result.code === "forbidden" || result.code === "picker_handoff_required" ? "denied" : "error",
      status: statusCode(result),
      siteId: ready.siteId,
    });
    return jsonStatus(result);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    throw error;
  }
}

/** Records a Google Picker grant for the stored managed asset folder (Option A). */
export async function PUT(request: Request) {
  try {
    const ready = await withContext(request, "editor");
    if (!ready.ok) return ready.response;
    const read = await readJsonBody(request);
    if (!read.ok) return read.response;
    const folderId = (read.body as { folderId?: unknown } | null)?.folderId;
    if (typeof folderId !== "string") return NextResponse.json({ error: "folderId is required" }, { status: 400 });
    if (devMockEnabled()) {
      try {
        devMockDocs().hideFolder(folderId, false);
      } catch {
        // Unknown mock ids still go through grant validation.
      }
    }
    const result = await grantSiteAssetFolder(ready.ctx, folderId, ready.siteId);
    await auditRequest(request, {
      event: "site.asset_folder",
      outcome: result.ok ? "ok" : "denied",
      status: statusCode(result),
      siteId: ready.siteId,
    });
    return jsonStatus(result);
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    throw error;
  }
}
