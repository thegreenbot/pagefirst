import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminSites } from "@/components/admin/admin-sites";
import { isSystemAdmin } from "@/lib/admin/system";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Every site with owner, organization, block state, and anomalies (#389). System admins only. */
export default async function AdminSitesPage() {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  return <AdminSites />;
}
