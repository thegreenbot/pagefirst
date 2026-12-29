import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { OpenDocPicker } from "@/components/open-doc-picker";
import { PagesTree } from "@/components/site/pages-tree";
import { AssetFolderPanel } from "@/components/site/asset-folder-panel";
import { NewSitePageForm } from "@/components/site/new-site-page-form";
import { MarketingSeedBanner } from "@/components/site/marketing-seed-banner";
import { databaseConfigured } from "@/lib/db/client";
import { isDevMockSiteId } from "@/lib/dev/sites";
import { devMockEnabled } from "@/lib/dev/mode";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getEditorSession, safeReturnPath } from "@/lib/session";
import { canEditSite } from "@/lib/site/editor-site";
import { isSiteId } from "@/lib/site/ids";
import { siteDisplayName } from "@/lib/site/root-folder";
import { canAccessSite } from "@/lib/tenant/orgs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Pages · Pagefirst", robots: { index: false, follow: false } };

/** The site workspace: every page of one site with its Drive root and status (#410, #439). */
export default async function SiteScopedPagesPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const session = await getEditorSession();
  const homeHref = await editorHomeHref();
  if (!session) {
    const returnTo = safeReturnPath(`/sites/${siteId}/pages`);
    redirect(returnTo ? `${homeHref}?${new URLSearchParams({ return: returnTo })}` : homeHref);
  }
  if (!isSiteId(siteId)) notFound();
  if (devMockEnabled() && !databaseConfigured()) {
    if (!isDevMockSiteId(siteId)) notFound();
  } else if (!session.sub || !(await canAccessSite(session.sub, siteId, "viewer"))) {
    notFound();
  }
  const siteName = await siteDisplayName(siteId);
  const canEdit = session.sub ? await canEditSite(session.sub, siteId) : false;
  return (
    <>
      <AppHeader active="pages" />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <p className="text-sm text-ink-soft">
          <a href={homeHref} className="text-green underline underline-offset-2">Dashboard</a>
        </p>
        <h1 className="mt-2 text-xl font-medium text-ink">{siteName}</h1>
        <p className="mt-1 text-sm text-ink-soft">Pages for this site. Open a page to edit it. Drafts have not been published yet; changed pages have edits that are not live.</p>
        {siteId === MARKETING_SITE_ID ? (
          <div className="mt-4">
            <MarketingSeedBanner />
          </div>
        ) : null}
        {canEdit ? (
          <div className="mt-4 flex flex-wrap items-end gap-4">
            <NewSitePageForm siteId={siteId} />
            <OpenDocPicker siteId={siteId} label="Open a Google Doc" ariaLabel={`Open a Google Doc in ${siteName}`} className="" />
          </div>
        ) : (
          <p className="mt-4 text-sm text-ink-soft">You can view this site. Creating or opening Docs needs the editor role.</p>
        )}
        <AssetFolderPanel siteId={siteId} canEdit={canEdit} />
        <div className="mt-6">
          <PagesTree siteId={siteId} workspace />
        </div>
      </main>
    </>
  );
}
