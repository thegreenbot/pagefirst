import { NextResponse } from "next/server";
import { getAdminAccountDetail, isValidAccountSub } from "@/lib/admin/accounts";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";

export const dynamic = "force-dynamic";

/** Read-only account detail: identity, orgs, billing, usage, sites and domains (#388). System administrators only. */
export async function GET(request: Request, context: { params: Promise<{ sub: string }> }) {
  const admin = await requireSystemAdmin(request, "admin.accounts");
  if (admin instanceof NextResponse) return admin;
  const { sub } = await context.params;
  if (!isValidAccountSub(sub)) {
    return NextResponse.json({ error: "Account not found." }, { status: 404 });
  }
  const detail = await getAdminAccountDetail(sub);
  if (!detail) {
    return NextResponse.json({ error: "Account not found." }, { status: 404 });
  }
  await auditRequest(request, {
    event: "admin.account.view",
    outcome: "ok",
    actorSub: admin.sub,
    pagePath: `account:${sub}`,
  });
  return NextResponse.json(detail);
}
