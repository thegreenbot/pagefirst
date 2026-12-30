import Link from "next/link";
import { Suspense, type ComponentType, type ReactNode } from "react";
import { dashboardRecentEdits, dashboardSites } from "@/lib/dashboard/data";
import { defaultDashboardLayout, type WidgetId } from "@/lib/dashboard/layout";
import { readDashboardLayout } from "@/lib/dashboard/preferences";
import { editorHref } from "@/lib/site/ids";
import { siteForOwner } from "@/lib/site/theme-config";
import { SiteCardActions } from "./site-card-actions";
import { WidgetGrid } from "./widget-grid";

const linkClass = "text-green underline underline-offset-2 hover:text-ink";
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

type WidgetProps = { sub: string; createPageAction: (formData: FormData) => Promise<void>; showPicker: boolean };

function WidgetError({ children }: { children: string }) {
  return <p className="mt-4 text-sm text-ink-soft">{children} Refresh the page to try again.</p>;
}

function canEditRole(role: string): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

async function SitesWidget({ sub, createPageAction, showPicker }: WidgetProps) {
  let sites = await dashboardSites(sub).catch(() => null);
  if (!sites) return <WidgetError>Could not load your sites.</WidgetError>;
  if (!sites.length) {
    await siteForOwner(sub).catch(() => null);
    sites = await dashboardSites(sub).catch(() => null);
  }
  if (!sites) return <WidgetError>Could not load your sites.</WidgetError>;
  if (!sites.length) {
    return (
      <p className="mt-4 text-sm text-ink-soft">
        Your Personal site is created the first time you open Pages. Refresh this dashboard to start a new page.
      </p>
    );
  }
  return (
    <ul className="mt-4 divide-y divide-rule">
      {sites.map((site) => {
        const titleId = `site-title-${site.id}`;
        return (
          <li key={site.id} className="py-4 first:pt-0 last:pb-0">
            <article aria-labelledby={titleId}>
              <h3 id={titleId} className="break-words font-medium text-ink">
                <Link className="underline-offset-2 hover:underline" href={`/sites/${encodeURIComponent(site.id)}/pages`} prefetch={false}>{site.name}</Link>
              </h3>
              <p className="mt-1 text-sm text-ink-soft">{site.pageCount} published {site.pageCount === 1 ? "page" : "pages"}</p>
              <SiteCardActions
                siteId={site.id}
                siteName={site.name}
                canEdit={canEditRole(site.role)}
                showPicker={showPicker}
                publishedUrl={site.publishedUrl}
                settingsPath={site.settingsPath}
                settingsLabel={site.settingsPath.startsWith("/edit/") ? "Site settings" : "Organization settings"}
                createPageAction={createPageAction}
              />
              {site.pages.length ? (
                <ul className="mt-3 grid gap-1 text-sm">
                  {site.pages.map((page) => (
                    <li key={page.fileId} className="break-words">
                      <Link className={linkClass} href={editorHref(page.fileId, site.id)} prefetch={false}>{page.path === "index" ? "Home page" : `/${page.path}`}</Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          </li>
        );
      })}
    </ul>
  );
}

async function RecentEditsWidget({ sub }: WidgetProps) {
  const edits = await dashboardRecentEdits(sub).catch(() => null);
  if (!edits) return <WidgetError>Could not load recent edits.</WidgetError>;
  if (!edits.length) {
    return <p className="mt-4 text-sm text-ink-soft">Pages you create, commit, or publish appear here. Open a site card to create or open a page.</p>;
  }
  return (
    <ul className="mt-4 divide-y divide-rule">
      {edits.map((edit) => (
        <li key={edit.fileId} className="py-3 first:pt-0 last:pb-0">
          <Link href={editorHref(edit.fileId, edit.siteId)} prefetch={false} className={`${linkClass} break-words font-medium`}>{edit.title}</Link>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft">
            {edit.siteName ? <span>{edit.siteName}</span> : null}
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

async function DashboardWidgets({ sub, createPageAction, showPicker }: WidgetProps) {
  const layout = await readDashboardLayout(sub).catch(() => null);
  const widgets = Object.fromEntries(Object.entries(widgetRenderers).map(([id, Widget]) => [
    id,
    <Suspense key={id} fallback={<p role="status" className="mt-4 text-sm text-ink-soft">Loading…</p>}>
      <Widget sub={sub} createPageAction={createPageAction} showPicker={showPicker} />
    </Suspense>,
  ])) as Record<WidgetId, ReactNode>;

  return (
    <>
      {layout ? null : <WidgetError>Could not load your dashboard preferences.</WidgetError>}
      <WidgetGrid initialLayout={layout ?? defaultDashboardLayout()} widgets={widgets} />
    </>
  );
}

export function Dashboard({ sub, createPageAction, showPicker }: {
  sub: string;
  createPageAction: (formData: FormData) => Promise<void>;
  showPicker: boolean;
}) {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-12">
      <h1 className="font-serif text-5xl tracking-tight text-ink">Dashboard</h1>
      <p className="mt-3 max-w-2xl text-sm text-ink-soft">Each site has its own pages. Create, open, or browse from the site you mean.</p>
      <Suspense fallback={<p role="status" className="mt-10 text-sm text-ink-soft">Loading dashboard widgets…</p>}>
        <DashboardWidgets sub={sub} createPageAction={createPageAction} showPicker={showPicker} />
      </Suspense>
    </main>
  );
}
