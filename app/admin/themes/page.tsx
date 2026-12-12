import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminThemes } from "@/components/admin-themes";
import { AppHeader } from "@/components/app-header";
import { isSystemAdmin } from "@/lib/admin/system";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Theme publishers and the submission queue (#68). Not found for anyone but a system administrator. */
export default async function AdminThemesPage() {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  return (
    <>
      <AppHeader active="admin" sessionSub={sub} />
      <AdminThemes homeHref={await editorHomeHref()} />
    </>
  );
}
