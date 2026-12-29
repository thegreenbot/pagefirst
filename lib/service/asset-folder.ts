import { isProviderFileId, isProviderFolderId } from "@/lib/content/ids";
import { driveFolderClientFor } from "@/lib/google/asset-folder-drive";
import {
  assertManagedFolderAllowed,
  ensureManagedAssetFolder,
  isValidManagedFolderId,
  ROOT_FOLDER_UNBOUND_MESSAGE,
  type AssetFolderRecord,
  type EnsureAssetFolderResult,
} from "@/lib/google/asset-folder";
import { boundRootFolderId } from "@/lib/site/root-folder";
import { assetFolderStore } from "@/lib/site/asset-folder-store";
import { isSiteId } from "@/lib/site/ids";
import { canAccessSite } from "@/lib/tenant/orgs";
import { databaseConfigured } from "@/lib/db/client";
import { devMockMemory } from "@/lib/dev/memory";
import { isDevMockSiteId } from "@/lib/dev/sites";
import { requireScope, ServiceError, type ServiceContext } from "./context";
import { contentToken, providerFor } from "./provider";
import { toServiceError } from "./upstream";
import { redact } from "@/lib/log";

export type AssetFolderFailureCode =
  | "picker_handoff_required"
  | "invalid_folder_id"
  | "folder_trashed"
  | "folder_moved"
  | "forbidden"
  | "not_found"
  | "upstream_error"
  | "root_folder_unbound";

export type AssetFolderStatus =
  | {
      ok: true;
      siteId: string;
      created: boolean;
      folderId: string | null;
      folderName: string | null;
      ownerSub: string | null;
      rootFolderId: string | null;
      unboundRoot: boolean;
    }
  | {
      ok: false;
      code: AssetFolderFailureCode;
      message: string;
      folderId?: string;
      ownerSub?: string;
      unboundRoot?: boolean;
    };

async function siteIdFor(ctx: ServiceContext, requested?: string): Promise<string> {
  const siteId = requested ?? ctx.siteId;
  if (!siteId || !isSiteId(siteId)) throw new ServiceError("invalid", "siteId is required");
  const sub = ctx.actor.sub;
  if (!sub) throw new ServiceError("unauthenticated", "Not signed in");
  if (devMockMemory()) {
    if (!isDevMockSiteId(siteId)) throw new ServiceError("not_found", "Site not found");
    return siteId;
  }
  if (databaseConfigured() && !(await canAccessSite(sub, siteId, "viewer"))) {
    throw new ServiceError("not_found", "Site not found");
  }
  return siteId;
}

function failClosedIfRestricted(ctx: ServiceContext, folderId: string | null): void {
  if (ctx.source.folderIds === undefined) return;
  if (!folderId) {
    throw new ServiceError("forbidden", "Managed asset folder is not allowed for this credential.");
  }
  assertManagedFolderAllowed(ctx.source.folderIds, folderId);
}

function statusFromResult(siteId: string, rootFolderId: string | null, result: EnsureAssetFolderResult): AssetFolderStatus {
  if (result.ok) {
    return {
      ok: true,
      siteId,
      created: true,
      folderId: result.record.folderId,
      folderName: result.record.name,
      ownerSub: result.record.ownerSub,
      rootFolderId,
      unboundRoot: false,
    };
  }
  return {
    ok: false,
    code: result.code,
    message: result.message,
    ...(result.code === "picker_handoff_required" ? { folderId: result.folderId, ownerSub: result.ownerSub } : {}),
    ...(result.code === "root_folder_unbound" ? { unboundRoot: true } : {}),
  };
}

/** Reads the stored managed folder without creating one. */
export async function readSiteAssetFolder(ctx: ServiceContext, requestedSiteId?: string): Promise<AssetFolderStatus> {
  requireScope(ctx, "pages:read");
  const siteId = await siteIdFor(ctx, requestedSiteId);
  const rootFolderId = await boundRootFolderId(siteId);
  if (!rootFolderId) {
    failClosedIfRestricted(ctx, null);
    return {
      ok: true,
      siteId,
      created: false,
      folderId: null,
      folderName: null,
      ownerSub: null,
      rootFolderId: null,
      unboundRoot: true,
    };
  }
  const record = await assetFolderStore().get(siteId);
  failClosedIfRestricted(ctx, record?.folderId ?? null);
  if (!record) {
    return {
      ok: true,
      siteId,
      created: false,
      folderId: null,
      folderName: null,
      ownerSub: null,
      rootFolderId,
      unboundRoot: false,
    };
  }
  const token = contentToken(ctx);
  const verified = await ensureManagedAssetFolder(
    { drive: driveFolderClientFor(ctx), store: assetFolderStore() },
    { siteId, actorSub: ctx.actor.sub!, accessToken: token, driveRootFolderId: rootFolderId },
  );
  return statusFromResult(siteId, rootFolderId, verified);
}

/** Creates or reuses the site's managed asset folder inside its bound Drive root. */
export async function ensureSiteAssetFolder(ctx: ServiceContext, requestedSiteId?: string): Promise<AssetFolderStatus> {
  requireScope(ctx, "pages:commit");
  const siteId = await siteIdFor(ctx, requestedSiteId);
  if (databaseConfigured() && ctx.actor.sub && !(await canAccessSite(ctx.actor.sub, siteId, "editor")) && !devMockMemory()) {
    throw new ServiceError("forbidden", "This needs the editor role in the site's organization.");
  }
  const existing = await assetFolderStore().get(siteId);
  if (ctx.source.folderIds) {
    // Restricted credentials cannot mint a folder whose id is not already on the allow-list.
    failClosedIfRestricted(ctx, existing?.folderId ?? null);
  }
  const rootFolderId = await boundRootFolderId(siteId);
  if (!rootFolderId) {
    return {
      ok: false,
      code: "root_folder_unbound",
      message: ROOT_FOLDER_UNBOUND_MESSAGE,
      unboundRoot: true,
    };
  }
  const token = contentToken(ctx);
  const result = await ensureManagedAssetFolder(
    { drive: driveFolderClientFor(ctx), store: assetFolderStore() },
    { siteId, actorSub: ctx.actor.sub!, accessToken: token, driveRootFolderId: rootFolderId },
  );
  if (result.ok) failClosedIfRestricted(ctx, result.record.folderId);
  return statusFromResult(siteId, rootFolderId, result);
}

/**
 * Completes the one-time Picker handoff: the picked id must be the stored
 * managed folder, and the caller's `drive.file` token must then see it.
 */
export async function grantSiteAssetFolder(
  ctx: ServiceContext,
  folderId: string,
  requestedSiteId?: string,
): Promise<AssetFolderStatus> {
  requireScope(ctx, "pages:commit");
  const siteId = await siteIdFor(ctx, requestedSiteId);
  if (!isValidManagedFolderId(folderId)) throw new ServiceError("invalid", "folderId is invalid");
  const record = await assetFolderStore().get(siteId);
  if (!record) throw new ServiceError("not_found", "Managed asset folder was not found.");
  failClosedIfRestricted(ctx, record.folderId);
  if (record.folderId !== folderId) {
    throw new ServiceError("invalid", "Pick the site's managed asset folder.");
  }
  const rootFolderId = await boundRootFolderId(siteId);
  const token = contentToken(ctx);
  const verified = await ensureManagedAssetFolder(
    { drive: driveFolderClientFor(ctx), store: assetFolderStore() },
    { siteId, actorSub: ctx.actor.sub!, accessToken: token, driveRootFolderId: rootFolderId },
  );
  return statusFromResult(siteId, rootFolderId, verified);
}

/**
 * Folder-scoped credentials may touch a managed asset only when the asset sits
 * in the managed folder AND that folder id is explicitly on `siteFolders`.
 * Never auto-widens the allow-list.
 */
export async function requireManagedAsset(ctx: ServiceContext, fileId: string, siteId?: string): Promise<AssetFolderRecord> {
  const resolved = await siteIdFor(ctx, siteId);
  const record = await assetFolderStore().get(resolved);
  if (!record) throw new ServiceError("not_found", "Managed asset folder was not found.");
  assertManagedFolderAllowed(ctx.source.folderIds, record.folderId);
  if (!isProviderFileId(ctx.source.provider, fileId) && !isProviderFolderId(ctx.source.provider, fileId)) {
    throw new ServiceError("not_found", "Page not found");
  }
  if (fileId === record.folderId) return record;
  const token = contentToken(ctx);
  const parentsOf = providerFor(ctx).parentsOf;
  if (!parentsOf) throw new ServiceError("forbidden", "This credential is limited to certain site folders.");
  let parents: string[];
  try {
    parents = await parentsOf(token, fileId);
  } catch (err) {
    throw toServiceError(err, "Could not check the asset's folder.", (text) => redact(text, token));
  }
  if (!parents.includes(record.folderId)) {
    throw new ServiceError("not_found", "Page not found");
  }
  return record;
}
