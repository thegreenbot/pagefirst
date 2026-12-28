import Link from "next/link";
import { Suspense, type ComponentType, type ReactNode } from "react";
import { NewPageForm } from "@/components/new-page-form";
import { OpenDocPicker } from "@/components/open-doc-picker";
import { dashboardRecentEdits, dashboardSites } from "@/lib/dashboard/data";
import { defaultDashboardLayout, type WidgetId } from "@/lib/dashboard/layout";
import { readDashboardLayout } from "@/lib/dashboard/preferences";
import { WidgetGrid } from "./widget-grid";

const linkClass = "text-green underline underline-offset-2 hover:text-ink";
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

type WidgetProps = { sub: string };

function WidgetError({ children }: { children: string }) {
  return <p className="mt-4 text-sm text-ink-soft">{children} Refresh the page to try again.</p>;
}

async function SitesWidget({ sub }: WidgetProps) {
  const sites = await dashboardSites(sub).catch(() => null);
  if (!sites) return <WidgetError>Could not load your sites.</WidgetError>;
  if (!sites.length) {
    return <p className="mt-4 text-sm text-ink-soft">Your sites appear here after you publish a page. <a className={linkClass} href="#dashboard-page-actions">Create or open a page</a> to get started.</p>;
  }
  return (
    <ul className="mt-4 divide-y divide-rule">
      {sites.map((site) => (
        <li key={site.id} className="py-4 first:pt-0 last:pb-0">
          <h3 className="break-words font-medium text-ink"><Link className="underline-offset-2 hover:underline" href={`/sites/${encodeURIComponent(site.id)}/pages`} prefetch={false}>{site.name}</Link></h3>
          <p className="mt-1 text-sm text-ink-soft">{site.pageCount} published {site.pageCount === 1 ? "page" : "pages"}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <Link className={linkClass} href={`/sites/${encodeURIComponent(site.id)}/pages`} prefetch={false}>All pages</Link>
            {site.publishedUrl ? <a className={linkClass} href={site.publishedUrl}>Live site</a> : null}
            <Link className={linkClass} href={site.settingsPath} prefetch={false}>
              {site.settingsPath.startsWith("/edit/") ? "Site settings" : "Organization settings"}
            </Link>
          </div>
          {site.pages.length ? (
            <ul className="mt-3 grid gap-1 text-sm">
              {site.pages.map((page) => (
                <li key={page.fileId} className="break-words">
                  <Link className={linkClass} href={`/edit/${encodeURIComponent(page.fileId)}?site=1`} prefetch={false}>{page.path === "index" ? "Home page" : `/${page.path}`}</Link>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

async function RecentEditsWidget({ sub }: WidgetProps) {
  const edits = await dashboardRecentEdits(sub).catch(() => null);
  if (!edits) return <WidgetError>Could not load recent edits.</WidgetError>;
  if (!edits.length) {
    return <p className="mt-4 text-sm text-ink-soft">Pages you create, commit, or publish appear here. <a className={linkClass} href="#dashboard-page-actions">Create or open a page</a> to get started.</p>;
  }
  return (
    <ul className="mt-4 divide-y divide-rule">
      {edits.map((edit) => (
        <li key={edit.fileId} className="py-3 first:pt-0 last:pb-0">
          <Link href={`/edit/${encodeURIComponent(edit.fileId)}?site=1`} prefetch={false} className={`${linkClass} break-words font-medium`}>{edit.title}</Link>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft">
            <span>{edit.status}</span>
            <time dateTime={edit.at}>Last edited {date.format(new Date(edit.at))}</time>
          </div>
        </li>
      ))}
    </ul>
  );
}

const widgetRenderers = {
  sites: SitesWidget,
  "recent-edits": RecentEditsWidget,
} satisfies Record<WidgetId, ComponentType<WidgetProps>>;

async function DashboardWidgets({ sub }: WidgetProps) {
  const layout = await readDashboardLayout(sub).catch(() => null);
  const widgets = Object.fromEntries(Object.entries(widgetRenderers).map(([id, Widget]) => [
    id,
    <Suspense key={id} fallback={<p role="status" className="mt-4 text-sm text-ink-soft">Loading…</p>}>
      <Widget sub={sub} />
    </Suspense>,
  ])) as Record<WidgetId, ReactNode>;

  return (
    <>
      {layout ? null : <WidgetError>Could not load your dashboard preferences.</WidgetError>}
      <WidgetGrid initialLayout={layout ?? defaultDashboardLayout()} widgets={widgets} />
    </>
  );
}

export function Dashboard({ sub, createPageAction, showPicker }: WidgetProps & {
  createPageAction: (formData: FormData) => Promise<void>;
  showPicker: boolean;
}) {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-12">
      <h1 className="font-serif text-5xl tracking-tight text-ink">Dashboard</h1>
      <section id="dashboard-page-actions" aria-labelledby="dashboard-page-actions-title" className="mt-8 border-b border-rule pb-8">
        <h2 id="dashboard-page-actions-title" className="font-serif text-2xl text-ink">Pages</h2>
        <NewPageForm action={createPageAction} className="mt-4" />
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 text-sm">
          {showPicker ? <OpenDocPicker /> : null}
          <Link href="?view=all" prefetch={false} className={`mt-4 py-2 ${linkClass}`}>Browse all pages</Link>
        </div>
      </section>
      <Suspense fallback={<p role="status" className="mt-10 text-sm text-ink-soft">Loading dashboard widgets…</p>}>
        <DashboardWidgets sub={sub} />
      </Suspense>
    </main>
  );
}
