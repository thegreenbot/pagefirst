import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { PagesTree } from "@/components/site/pages-tree";
import { NewSitePageForm } from "@/components/site/new-site-page-form";
import { MarketingSeedBanner } from "@/components/site/marketing-seed-banner";
import { databaseConfigured } from "@/lib/db/client";
import { DEV_MOCK_SITE_ID } from "@/lib/dev/identity";
import { devMockEnabled } from "@/lib/dev/mode";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getEditorSession, safeReturnPath } from "@/lib/session";
import { canAccessSite } from "@/lib/tenant/orgs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Pages · Pagefirst", robots: { index: false, follow: false } };

const SITE_ID = /^[\w-]{1,64}$/;

/** The site workspace: every page of one site with its Drive root and status (#410, #439). */
export default async function SiteScopedPagesPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const session = await getEditorSession();
  const homeHref = await editorHomeHref();
  if (!session) {
    const returnTo = safeReturnPath(`/sites/${siteId}/pages`);
    redirect(returnTo ? `${homeHref}?${new URLSearchParams({ return: returnTo })}` : homeHref);
  }
  if (!SITE_ID.test(siteId)) notFound();
  if (devMockEnabled() && !databaseConfigured()) {
    if (siteId !== DEV_MOCK_SITE_ID && siteId !== MARKETING_SITE_ID) notFound();
  } else if (!session.sub || !(await canAccessSite(session.sub, siteId, "viewer"))) {
    notFound();
  }
  return (
    <>
      <AppHeader active="pages" />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <h1 className="text-xl font-medium text-ink">Pages</h1>
        <p className="mt-1 text-sm text-ink-soft">Open a page to edit it. Drafts have not been published yet; changed pages have edits that are not live.</p>
        {siteId === MARKETING_SITE_ID ? (
          <div className="mt-4">
            <MarketingSeedBanner />
          </div>
        ) : null}
        <div className="mt-4">
          <PagesTree siteId={siteId} workspace />
        </div>
        <div className="mt-8">
          <NewSitePageForm siteId={siteId} />
        </div>
      </main>
    </>
  );
}
