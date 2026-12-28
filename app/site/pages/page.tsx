import { redirect } from "next/navigation";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getEditorSession, safeReturnPath } from "@/lib/session";
import { dashboardSites } from "@/lib/dashboard/data";

export const dynamic = "force-dynamic";

/** Old unscoped All pages URL: send the caller to their default site (#439). */
export default async function SitePagesRedirect({
  searchParams,
}: {
  searchParams: Promise<{ siteId?: string | string[] }>;
}) {
  const query = await searchParams;
  const requested = Array.isArray(query.siteId) ? query.siteId[0] : query.siteId;
  const session = await getEditorSession();
  const homeHref = await editorHomeHref();
  if (!session) {
    const returnTo = safeReturnPath("/site/pages");
    redirect(returnTo ? `${homeHref}?${new URLSearchParams({ return: returnTo })}` : homeHref);
  }
  if (requested && /^[\w-]{1,64}$/.test(requested)) redirect(`/sites/${encodeURIComponent(requested)}/pages`);
  if (!session.sub) redirect(homeHref);
  const sites = await dashboardSites(session.sub).catch(() => []);
  if (sites.length === 1) redirect(`/sites/${encodeURIComponent(sites[0]!.id)}/pages`);
  redirect(homeHref);
}
