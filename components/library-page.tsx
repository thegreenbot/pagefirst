import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { Dashboard } from "@/components/dashboard/dashboard";
import { NewPageForm } from "@/components/new-page-form";
import { OpenDocPicker } from "@/components/open-doc-picker";
import { SignedOutLibrary } from "@/components/signed-out-library";
import { SiteFooter } from "@/components/site-footer";
import { dashboardSites } from "@/lib/dashboard/data";
import { databaseConfigured } from "@/lib/db/client";
import { devMockEnabled } from "@/lib/dev/mode";
import { pickerOffered } from "@/lib/google/config";
import { editorHomeHref } from "@/lib/http/request-surface";
import type { Library } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { EDITOR_SIGN_IN_REQUIRED, getEditorSession, safeReturnPath, serverSessionsEnabled } from "@/lib/session";
import { canEditSite } from "@/lib/site/editor-site";
import { editorHref, isSiteId } from "@/lib/site/ids";
import { createPage, listPages } from "@/lib/store";
import { auditAction } from "@/lib/audit-request";
import { canAccessSite } from "@/lib/tenant/orgs";
import { notFound } from "next/navigation";

async function createPageAction(formData: FormData) {
  "use server";
  const session = await getEditorSession();
  if (!session) throw new ServiceError("unauthenticated", EDITOR_SIGN_IN_REQUIRED);
  const rawSite = formData.get("siteId");
  const siteId = typeof rawSite === "string" ? rawSite.trim() : "";
  const value = formData.get("title");
  const trimmed = typeof value === "string" ? value.trim() : "";
  const title = trimmed || "Untitled";
  if (!siteId) {
    const created = await createPage(title, session);
    await auditAction({ event: "page.create", outcome: "ok", fileId: created.page.fileId, resultRevisionId: created.page.revisionId, pagePath: created.page.path });
    redirect(editorHref(created.page.fileId));
  }
  if (!isSiteId(siteId)) throw new ServiceError("invalid", "siteId is required");
  if (!session.sub) throw new ServiceError("unauthenticated", EDITOR_SIGN_IN_REQUIRED);
  if (devMockEnabled() && !databaseConfigured()) {
    if (!(await canEditSite(session.sub, siteId))) notFound();
  } else {
    if (!(await canAccessSite(session.sub, siteId, "viewer"))) notFound();
    if (!(await canAccessSite(session.sub, siteId, "editor"))) {
      throw new ServiceError("forbidden", "This needs the editor role in the site's organization.");
    }
  }
  const created = await createPage(title, session, siteId);
  await auditAction({ event: "page.create", outcome: "ok", fileId: created.page.fileId, resultRevisionId: created.page.revisionId, pagePath: created.page.path, siteId });
  redirect(editorHref(created.page.fileId, siteId));
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return message || "Could not load pages.";
}

function firstQuery(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The signed-in page library. On the app host this is `/`. On one origin it is `/library`. */
export async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; return?: string | string[]; view?: string | string[] }>;
}) {
  const query = await searchParams;
  const google = firstQuery(query.google);
  const session = await getEditorSession();
  if (!session) {
    const returnTo = safeReturnPath(firstQuery(query.return));
    const loginHref = returnTo ? `/api/auth/google?${new URLSearchParams({ return: returnTo })}` : "/api/auth/google";
    return <SignedOutLibrary loginHref={loginHref} googleError={google} />;
  }
  const sub = (serverSessionsEnabled() || devMockEnabled()) && session.sub ? session.sub : null;
  if (sub && firstQuery(query.view) === "all") {
    const sites = await dashboardSites(sub).catch(() => []);
    if (sites.length === 1) redirect(`/sites/${encodeURIComponent(sites[0]!.id)}/pages`);
    redirect(await editorHomeHref());
  }
  if (sub) {
    return (
      <>
        <AppHeader active="pages" />
        <Dashboard sub={sub} createPageAction={createPageAction} showPicker={pickerOffered() || devMockEnabled()} />
        <SiteFooter />
      </>
    );
  }

  let library: Library | undefined;
  let loadError: string | undefined;
  try {
    library = await listPages(session);
  } catch (error) {
    loadError = messageOf(error);
  }

  const showSampleNote = library?.sample === true;

  return (
    <>
      <AppHeader active="pages" />
      <main className="mx-auto max-w-5xl px-5 pb-16">
        <section className="border-b border-rule py-14">
          <h1 className="font-serif text-5xl tracking-tight text-ink">Pages</h1>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-soft">
            An author edits the preview. Commit writes the Google Doc. Publish uploads a static snapshot.
          </p>
          {showSampleNote ? (
            <p className="mt-6 max-w-2xl text-sm leading-relaxed text-ink-soft">
              These are sample pages.{" "}
              <a id="login" href="/api/auth/google" className="scroll-mt-24 text-green underline underline-offset-2">
                Connect Google
              </a>{" "}
              to edit Docs you own.
            </p>
          ) : null}
        </section>

        <section className="py-14">
          {loadError ? (
            <p role="alert" className="mb-8 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
              {loadError}
            </p>
          ) : null}

          {library && library.pages.length === 0 ? <p className="text-ink-soft">No pages yet.</p> : null}

          {library && library.pages.length > 0 ? (
            <ul className="divide-y divide-rule border-y border-rule">
              {library.pages.map((page) => (
                <li key={page.fileId}>
                  <Link href={editorHref(page.fileId)} className="block py-4 text-ink">
                    <span className="block font-serif text-2xl tracking-tight">{page.title}</span>
                    <span className="mt-1 block text-sm text-ink-soft">
                      {page.path}
                      {page.changed ? (
                        <span className="ml-3 border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink">Changed in Google Doc</span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}

          <NewPageForm action={createPageAction} />
          {pickerOffered() && !showSampleNote ? <OpenDocPicker /> : null}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
