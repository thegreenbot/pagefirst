import { NextResponse } from "next/server";
import { ownSite } from "@/lib/api/site";
import { v1 } from "@/lib/api/v1";
import { ensureSiteAssetFolder, readSiteAssetFolder, type AssetFolderStatus } from "@/lib/service/asset-folder";
import { requireScope, ServiceError, type ServiceContext } from "@/lib/service/context";
import { siteForOwner } from "@/lib/site/theme-config";

export const dynamic = "force-dynamic";

function asServiceResult(result: AssetFolderStatus) {
  if (result.ok) return result;
  if (result.code === "picker_handoff_required") {
    throw new ServiceError("forbidden", result.message);
  }
  if (result.code === "root_folder_unbound" || result.code === "folder_trashed" || result.code === "folder_moved") {
    throw new ServiceError("conflict", result.message);
  }
  if (result.code === "forbidden") throw new ServiceError("forbidden", result.message);
  if (result.code === "not_found" || result.code === "invalid_folder_id") throw new ServiceError("not_found", result.message);
  throw new ServiceError("upstream_error", result.message);
}

/** The site's managed Drive asset folder, without creating one. */
export function GET(request: Request) {
  return v1(request, "v1-site-asset-folder-get", 120, async (ctx) => {
    const siteId = await ownSite(ctx, "pages:read");
    return asServiceResult(await readSiteAssetFolder(ctx, siteId));
  });
}

/** Creates or reuses the managed asset folder. Restricted keys must already list its id. */
export function POST(request: Request) {
  return v1(
    request,
    "v1-site-asset-folder-ensure",
    20,
    async (ctx: ServiceContext) => {
      requireScope(ctx, "pages:commit");
      if (!ctx.actor.sub) throw new ServiceError("unauthenticated", "Not signed in");
      const siteId = ctx.siteId ?? (await siteForOwner(ctx.actor.sub));
      const result = asServiceResult(await ensureSiteAssetFolder(ctx, siteId));
      return NextResponse.json(result);
    },
    { idempotent: true, audit: "site.asset_folder" },
  );
}
