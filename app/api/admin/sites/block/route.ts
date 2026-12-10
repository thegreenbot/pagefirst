import { NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { readJsonObject } from "@/lib/http/body";
import { blockSite, TakedownError, unblockSite } from "@/lib/publish/takedown";

export const dynamic = "force-dynamic";

/**
 * Kill switch for one site: POST { target, reason } blocks it, DELETE { target }
 * lifts the block. `target` is any hostname of the site or its site id. System
 * administrators only; every change is audited.
 */
async function handle(request: Request, block: boolean) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  if (typeof body.target !== "string" || !body.target.trim() || (block && typeof body.reason !== "string")) {
    return NextResponse.json({ error: block ? "Send target and reason." : "Send target." }, { status: 400 });
  }
  try {
    const site = block ? await blockSite(body.target, String(body.reason)) : await unblockSite(body.target);
    await auditRequest(request, {
      event: block ? "admin.site_block" : "admin.site_unblock",
      outcome: "ok",
      siteId: site.siteId,
      pagePath: block ? `reason:${String(body.reason).trim().slice(0, 200)}` : null,
      actorSub: admin.sub,
    });
    return NextResponse.json({ blocked: block, siteId: site.siteId, hostnames: site.hostnames });
  } catch (error) {
    if (error instanceof TakedownError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Storage did not accept the change; try again." }, { status: 502 });
  }
}

export const POST = (request: Request) => handle(request, true);
export const DELETE = (request: Request) => handle(request, false);
