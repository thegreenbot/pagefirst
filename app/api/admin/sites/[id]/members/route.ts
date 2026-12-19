import { NextResponse } from "next/server";
import { addSiteMember, AdminSiteError } from "@/lib/admin/site-access";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { readJsonObject } from "@/lib/http/body";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Adds a member or updates their role on a site's organization (including personal orgs). System admins only; audited. */
export async function POST(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  if (typeof body.sub !== "string" || typeof body.role !== "string") {
    return NextResponse.json({ error: "Send sub and role." }, { status: 400 });
  }

  try {
    const result = await addSiteMember({ siteId: id, sub: body.sub, role: body.role });
    await auditRequest(request, {
      event: "admin.site.member_added",
      outcome: "ok",
      siteId: result.siteId,
      pagePath: `member:${result.orgId}:${result.sub}:${result.beforeRole ?? "none"}->${result.afterRole}`,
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
