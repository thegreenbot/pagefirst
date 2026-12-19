import { NextResponse } from "next/server";
import { AdminSiteError, assignSiteOwner, unbindSiteOwner } from "@/lib/admin/site-access";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { readJsonObject } from "@/lib/http/body";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Reassigns a site's owner/organization or explicitly unbinds it. System administrators only; audited. */
export async function PATCH(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  try {
    if (body.action === "reassign") {
      if (typeof body.ownerSub !== "string" || !body.ownerSub.trim()) {
        return NextResponse.json(
          { error: "ownerSub is required to reassign a site. Use action 'unbind' to clear ownership." },
          { status: 400 },
        );
      }
      if (body.orgId !== undefined && typeof body.orgId !== "string") {
        return NextResponse.json({ error: "orgId must be a string." }, { status: 400 });
      }
      const orgId = typeof body.orgId === "string" && body.orgId.trim() ? body.orgId.trim() : undefined;
      const result = await assignSiteOwner({ siteId: id, ownerSub: body.ownerSub, orgId });
      await auditRequest(request, {
        event: "admin.site.owner_changed",
        outcome: "ok",
        siteId: result.siteId,
        pagePath: `owner:${result.before.ownerSub ?? "none"}/${result.before.orgId ?? "none"}->${result.after.ownerSub}/${result.after.orgId}`,
        actorSub: admin.sub,
      });
      return NextResponse.json(result);
    }

    if (body.action === "unbind") {
      if (body.confirm !== true) {
        return NextResponse.json({ error: "Send confirm: true to unbind this site." }, { status: 400 });
      }
      const result = await unbindSiteOwner(id);
      await auditRequest(request, {
        event: "admin.site.unbound",
        outcome: "ok",
        siteId: result.siteId,
        pagePath: `unbind:${result.before.ownerSub ?? "none"}/${result.before.orgId ?? "none"}->none/none`,
        actorSub: admin.sub,
      });
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "action must be 'reassign' or 'unbind'." }, { status: 400 });
  } catch (error) {
    if (error instanceof AdminSiteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
