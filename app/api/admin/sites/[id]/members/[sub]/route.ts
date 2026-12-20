import { NextResponse } from "next/server";
import { AdminSiteError, removeSiteMember } from "@/lib/admin/site-access";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; sub: string }> };

/** Removes a member from a site's organization. Refuses removing the site owner or last org owner. */
export async function DELETE(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id, sub } = await params;

  try {
    const result = await removeSiteMember({ siteId: id, sub });
    await auditRequest(request, {
      event: "admin.site.member_removed",
      outcome: "ok",
      siteId: result.siteId,
      pagePath: `member:${result.orgId}:${result.sub}:${result.beforeRole}->none`,
      actorSub: admin.sub,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AdminSiteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
