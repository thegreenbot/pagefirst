import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAccounts } from "@/components/admin/admin-accounts";
import { isSystemAdmin } from "@/lib/admin/system";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** System-admin accounts list (#387). Not found for anyone but a system administrator. */
export default async function AdminAccountsPage() {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  return <AdminAccounts />;
}
