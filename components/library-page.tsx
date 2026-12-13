import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { Dashboard } from "@/components/dashboard/dashboard";
import { NewPageForm } from "@/components/new-page-form";
import { OpenDocPicker } from "@/components/open-doc-picker";
import { SignedOutLibrary } from "@/components/signed-out-library";
import { SiteFooter } from "@/components/site-footer";
import { devMockEnabled } from "@/lib/dev/mode";
import { pickerOffered } from "@/lib/google/config";
import { editorHomeHref } from "@/lib/http/request-surface";
import type { Library } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { EDITOR_SIGN_IN_REQUIRED, getEditorSession, safeReturnPath, serverSessionsEnabled } from "@/lib/session";
import { createPage, listPages } from "@/lib/store";
import { auditAction } from "@/lib/audit-request";

async function createPageAction(formData: FormData) {
  "use server";
  const session = await getEditorSession();
  if (!session) throw new ServiceError("unauthenticated", EDITOR_SIGN_IN_REQUIRED);
  const value = formData.get("title");
  const trimmed = typeof value === "string" ? value.trim() : "";
  const title = trimmed || "Untitled";
  const created = await createPage(title, session);
  await auditAction({ event: "page.create", outcome: "ok", fileId: created.page.fileId, resultRevisionId: created.page.revisionId, pagePath: created.page.path });
  redirect(`/edit/${created.page.fileId}`);
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return message || "Could not load pages.";
}

/** The signed-in page library. On the app host this is `/`. On one origin it is `/library`. */
export async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; return?: string | string[]; view?: string | string[] }>;
}) {
  const query = await searchParams;
  const google = Array.isArray(query.google) ? query.google[0] : query.google;
  const session = await getEditorSession();
  if (!session) {
    const returnTo = safeReturnPath(Array.isArray(query.return) ? query.return[0] : query.return);
    const loginHref = returnTo ? `/api/auth/google?${new URLSearchParams({ return: returnTo })}` : "/api/auth/google";
    return <SignedOutLibrary loginHref={loginHref} googleError={google} />;
  }
  const sub = serverSessionsEnabled() && !devMockEnabled() ? session.sub : null;
  if (sub && query.view !== "all") {
    return (
      <>
        <AppHeader active="pages" />
        <Dashboard sub={sub} createPageAction={createPageAction} showPicker={pickerOffered()} />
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
          {sub ? <Link href={await editorHomeHref()} className="mb-4 inline-block text-sm text-green underline underline-offset-2">Back to dashboard</Link> : null}
          <h1 className="font-serif text-5xl tracking-tight text-ink">Pages</h1>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-soft">
            An author edits the preview. Commit writes the Google Doc. Publish uploads a static snapshot.
          </p>
          {showSampleNote ? (
            <p className="mt-6 max-w-2xl text-sm leading-relaxed text-ink-soft">
              These are sample pages.{" "}
              <a href="/api/auth/google" className="text-green underline underline-offset-2">
                Connect Google
              </a>{" "}
              to edit Docs you own.
            </p>
          ) : devMockEnabled() ? null : (
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
              <form action="/api/auth/logout" method="post">
                <button type="submit" className="text-sm text-green underline underline-offset-2">
                  Sign out of Google
                </button>
              </form>
              <form action="/api/auth/disconnect" method="post">
                <button type="submit" className="text-sm text-ink-soft underline underline-offset-2">
                  Sign out everywhere
                </button>
              </form>
            </div>
          )}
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
                  <Link href={`/edit/${page.fileId}`} className="block py-4 text-ink">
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
