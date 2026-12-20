import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminSiteDetailView } from "@/components/admin/admin-site-detail";
import { getAdminSiteDetail } from "@/lib/admin/site-access";
import { isSystemAdmin } from "@/lib/admin/system";
import { databaseConfigured } from "@/lib/db/client";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Site detail, ownership reassignment, unbinding, and access management (#390). System admins only. */
export default async function AdminSiteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  if (!databaseConfigured()) notFound();
  const { id } = await params;
  const site = await getAdminSiteDetail(id);
  if (!site) notFound();
  return <AdminSiteDetailView initialSite={site} />;
}
