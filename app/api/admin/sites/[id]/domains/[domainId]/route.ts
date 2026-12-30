import { NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { domainErrorResponse } from "@/lib/domains/request";
import { adminDetachSiteDomain } from "@/lib/domains/service";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; domainId: string }> };

/** Detaches a domain from a site and removes its R2 host record. System administrators only; audited. */
export async function DELETE(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id, domainId } = await params;
  try {
    const domain = await adminDetachSiteDomain(admin.sub, id, domainId);
    await auditRequest(request, {
      event: "admin.site.domain_detached",
      outcome: "ok",
      siteId: id,
      pagePath: domain.hostname,
      actorSub: admin.sub,
    });
    return NextResponse.json({ ok: true, hostname: domain.hostname });
  } catch (error) {
    return domainErrorResponse(error);
  }
}
