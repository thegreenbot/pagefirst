import { NextResponse } from "next/server";
import { listAdminSites, parsePagination } from "@/lib/admin/sites";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";

/** Lists every site with owner, organization, domain, publish, block, and anomaly details. System admins only. */
export async function GET(request: Request) {
  const admin = await requireSystemAdmin(request, "admin.sites");
  if (admin instanceof NextResponse) return admin;
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim().slice(0, 200);
  const { limit, offset } = parsePagination({
    limit: searchParams.get("limit"),
    offset: searchParams.get("offset"),
  });
  const result = await listAdminSites({ q, limit, offset });
  await auditRequest(request, {
    event: "admin.sites.list",
    outcome: "ok",
    actorSub: admin.sub,
    pagePath: q ? `limit:${limit},offset:${offset},search:1` : `limit:${limit},offset:${offset}`,
  });
  return NextResponse.json(result);
}
