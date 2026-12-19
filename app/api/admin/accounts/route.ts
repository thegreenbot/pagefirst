import { NextResponse } from "next/server";
import { listAdminAccounts, parsePagination } from "@/lib/admin/accounts";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";

/** Read-only list of accounts, plans, orgs and billing status (#387). System administrators only. */
export async function GET(request: Request) {
  const admin = await requireSystemAdmin(request, "admin.accounts");
  if (admin instanceof NextResponse) return admin;
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const { limit, offset } = parsePagination(url);
  const result = await listAdminAccounts({ q: q || undefined, limit, offset });
  await auditRequest(request, {
    event: "admin.accounts.list",
    outcome: "ok",
    actorSub: admin.sub,
    pagePath: q ? `q:${q.slice(0, 100)}` : null,
  });
  return NextResponse.json(result);
}
