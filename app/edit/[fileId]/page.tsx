import type { Metadata } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppHeader, getAppNavigation } from "@/components/app-header";
import { PageEditor } from "@/components/editor/page-editor";
import { databaseConfigured } from "@/lib/db/client";
import { devMockEnabled } from "@/lib/dev/mode";
import { DEV_TEMPLATE_COOKIE, DEV_THEME_COOKIE, devThemeSeed, resolveDevTheme } from "@/lib/dev/themes";
import { isSafeId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { getPage, listPages, sessionContext } from "@/lib/store";
import type { PagePayload } from "@/lib/page/types";
import { availableThemes, renderContextFor } from "@/lib/site/theme-config";
import { getEditorSession, safeReturnPath } from "@/lib/session";
import { resolveEditorSite } from "@/lib/site/editor-site";
import { editorHref, isSiteId } from "@/lib/site/ids";
import { pageStatusInTree, pagesInTree } from "@/lib/site/page-tree";
import { sitePages } from "@/lib/site/pages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

function firstQuery(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function EditPage({
  params,
  searchParams,
}: {
  params: Promise<{ fileId: string }>;
  searchParams: Promise<{ settings?: string | string[]; site?: string | string[]; siteId?: string | string[] }>;
}) {
  const [{ fileId }, query] = await Promise.all([params, searchParams]);
  const siteFlag = firstQuery(query.site);
  const requestedSite = firstQuery(query.siteId)?.trim() || null;
  const session = await getEditorSession();
  if (!session) {
    const next = requestedSite && isSiteId(requestedSite)
      ? editorHref(fileId, requestedSite)
      : `/edit/${fileId}${siteFlag === "1" ? "?site=1" : ""}`;
    const returnTo = safeReturnPath(next);
    redirect(returnTo ? `/?${new URLSearchParams({ return: returnTo })}` : "/");
  }
  if (!isSafeId(fileId)) notFound();
  let payload: PagePayload | null;
  try {
    payload = await getPage(fileId, session);
  } catch (error) {
    // Say what Google answered instead of a bare error page, e.g. a Doc this account has not opened with the app (#15).
    if (error instanceof ServiceError) return <CannotOpen code={error.code} detail={error.message} />;
    throw error;
  }
  if (!payload) return <CannotOpen code="not_found" detail="Page not found" />;
  // Sample pages have no site. A leftover `?siteId=sample` from the pages tree must still open.
  if (!payload.sample && requestedSite && !isSiteId(requestedSite)) notFound();
  // The preview frame inherits this page's CSP, so its bridge script needs this request's nonce.
  const nonce = (await headers()).get("x-nonce") ?? "";
  // The site's locked theme and stored presentation (#56); sample pages use the default theme.
  const sub = session.sub;
  const resolved = payload.sample ? null : await resolveEditorSite(sub, fileId, requestedSite);
  if (!payload.sample && requestedSite && !resolved) notFound();
  if (!requestedSite && resolved && (siteFlag === "1" || siteFlag === undefined)) {
    const extra = firstQuery(query.settings) === "site" ? { settings: "site" } : undefined;
    redirect(editorHref(fileId, resolved.siteId, extra));
  }
  const siteId = resolved?.siteId;
  const siteName = resolved?.siteName;
  const [context, tree, sampleLibrary] = await Promise.all([
    renderContextFor(sub, fileId, siteId),
    siteId && (databaseConfigured() || devMockEnabled())
      ? sitePages(await sessionContext(undefined, session), siteId, { libraryWhenUnbound: true }).catch(() => null)
      : Promise.resolve(null),
    payload.sample ? listPages(session).catch(() => null) : Promise.resolve(null),
  ]);
  const themes = context.config ? await availableThemes(siteId) : [];
  // Disk themes for the preview only (#266). Publish still uses the locked package.
  const devMock = devMockEnabled();
  const devJar = devMock ? await cookies() : null;
  const devTheme = devJar
    ? resolveDevTheme({ name: devJar.get(DEV_THEME_COOKIE)?.value ?? null, template: devJar.get(DEV_TEMPLATE_COOKIE)?.value ?? null })
    : null;
  const drift = payload.changedInDoc;
  const navigation = await getAppNavigation({ sessionSub: sub, signedIn: !payload.sample });
  const openSettings = Boolean(context.config) && firstQuery(query.settings) === "site";
  const switcherPages = payload.sample
    ? sampleLibrary?.pages.map(({ fileId: id, title, path }) => ({ fileId: id, title, path }))
    : tree && !tree.sample
      ? pagesInTree(tree.tree)
      : undefined;
  const listedStatus = tree && !tree.sample ? pageStatusInTree(tree.tree, fileId) : null;
  const pageLive = listedStatus === "published" || listedStatus === "changed";
  return (
    <>
      <PageEditor
        key={payload.page.fileId}
        initial={payload.page}
        sample={payload.sample}
        sitePages={switcherPages}
        siteId={siteId}
        siteName={siteName}
        theme={devTheme?.theme ?? context.theme}
        devMock={devMock}
        devSnapshot={devTheme ? devThemeSeed(devTheme) : null}
        siteConfig={
          context.config
            ? {
                settings: context.config.settings,
                tokens: context.config.tokens,
              }
            : null
        }
        presentation={context.presentation}
        themes={themes}
        nonce={nonce}
        drift={drift ?? null}
        dataTablesAllowed={payload.dataTablesAllowed !== false}
        changedInSheet={payload.changedInSheet === true}
        navigation={navigation}
        initialSettingsOpen={openSettings}
        initiallyLive={pageLive}
      />
    </>
  );
}

async function CannotOpen({ code, detail }: { code: string; detail: string }) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-2xl px-5 py-24">
        <h1 className="font-serif text-3xl tracking-tight text-ink">Pagefirst can&apos;t open this Doc</h1>
        <p className="mt-4 leading-relaxed text-ink-soft">
          Google did not give this account access to the Doc through Pagefirst. Open it with <strong>Open a Google Doc</strong> on the home page, or ask its owner to share it with you.
        </p>
        <p className="mt-4 text-sm text-ink-soft">
          Google said: {detail} ({code})
        </p>
        <Link href="/" className="mt-8 inline-block border border-ink px-4 py-2 text-sm text-ink">
          Back to pages
        </Link>
      </main>
    </>
  );
}
