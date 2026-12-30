import { NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { domainErrorResponse } from "@/lib/domains/request";
import { adminAttachSiteDomain } from "@/lib/domains/service";
import { readJsonObject } from "@/lib/http/body";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Directly attaches a hostname (including the publish domain apex/www) to a site. System administrators only; audited. */
export async function POST(request: Request, { params }: Params) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  if (typeof body.hostname !== "string" || !body.hostname.trim()) {
    return NextResponse.json({ error: "A hostname is required." }, { status: 400 });
  }
  try {
    const domain = await adminAttachSiteDomain(admin.sub, id, body.hostname);
    await auditRequest(request, {
      event: "admin.site.domain_attached",
      outcome: "ok",
      siteId: id,
      pagePath: domain.hostname,
      actorSub: admin.sub,
    });
    return NextResponse.json({ domain }, { status: 201 });
  } catch (error) {
    return domainErrorResponse(error);
  }
}
