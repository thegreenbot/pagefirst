import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAccountDetail } from "@/components/admin/admin-account-detail";
import { getAdminAccountDetail, isValidAccountSub } from "@/lib/admin/accounts";
import { isSystemAdmin } from "@/lib/admin/system";
import { recordAudit } from "@/lib/audit";
import { databaseConfigured } from "@/lib/db/client";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Read-only account detail page (#388). Returns 404 for non-admins or unknown accounts. */
export default async function AdminAccountDetailPage({ params }: { params: Promise<{ sub: string }> }) {
  const actorSub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(actorSub)) notFound();
  const { sub: targetSub } = await params;
  if (!isValidAccountSub(targetSub) || !databaseConfigured()) notFound();
  const detail = await getAdminAccountDetail(targetSub);
  if (!detail) notFound();
  await recordAudit({
    event: "admin.account.view",
    outcome: "ok",
    actorSub,
    pagePath: `account:${targetSub}`,
  });
  return <AdminAccountDetail detail={detail} />;
}
