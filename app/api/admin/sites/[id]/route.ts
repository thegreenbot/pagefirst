import { NextResponse } from "next/server";
import { getAdminSiteDetail } from "@/lib/admin/site-access";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Returns full admin details for one site including owner, org, members, domains, block state, and anomalies. */
export async function GET(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  const site = await getAdminSiteDetail(id);
  if (!site) return NextResponse.json({ error: "Site not found." }, { status: 404 });
  await auditRequest(request, {
    event: "admin.site.view",
    outcome: "ok",
    siteId: site.id,
    actorSub: admin.sub,
  });
  return NextResponse.json(site);
}
