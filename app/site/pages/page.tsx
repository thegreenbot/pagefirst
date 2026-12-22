import type { Metadata } from "next";
import { AppHeader } from "@/components/app-header";
import { PagesTree } from "@/components/site/pages-tree";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Pages · Pagefirst", robots: { index: false, follow: false } };

/** The site workspace: every page of the site with its status (#410). */
export default function SitePagesPage() {
  return (
    <>
      <AppHeader active="pages" />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <h1 className="text-xl font-medium text-ink">Pages</h1>
        <p className="mt-1 text-sm text-ink-soft">Open a page to edit it. Drafts have not been published yet; changed pages have edits that are not live.</p>
        <div className="mt-4">
          <PagesTree />
        </div>
      </main>
    </>
  );
}
