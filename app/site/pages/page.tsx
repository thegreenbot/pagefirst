import { redirect } from "next/navigation";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getEditorSession, safeReturnPath } from "@/lib/session";
import { siteForOwner } from "@/lib/site/theme-config";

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
  redirect(`/sites/${encodeURIComponent(await siteForOwner(session.sub))}/pages`);
}
