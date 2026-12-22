import { notFound, redirect } from "next/navigation";
import { isSystemAdmin } from "@/lib/admin/system";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Landing route for /admin (#386). Non-admins get 404 rather than a redirect. */
export default async function AdminIndexPage() {
  const sub = await getSessionSub().catch(() => null);
  if (!isSystemAdmin(sub)) notFound();
  redirect("/admin/themes");
}
