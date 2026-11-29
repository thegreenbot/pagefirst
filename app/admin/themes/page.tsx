import { notFound } from "next/navigation";
import { AdminThemes } from "@/components/admin-themes";
import { isSystemAdmin } from "@/lib/admin/system";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Theme publishers and the submission queue (#68). Not found for anyone but a system administrator. */
export default async function AdminThemesPage() {
  if (!isSystemAdmin(await getSessionSub().catch(() => null))) notFound();
  return <AdminThemes />;
}
