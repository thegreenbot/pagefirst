import type { Metadata } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppHeader, getAppNavigation } from "@/components/app-header";
import { PageEditor } from "@/components/editor/page-editor";
import { devMockEnabled } from "@/lib/dev/mode";
import { DEV_TEMPLATE_COOKIE, DEV_THEME_COOKIE, devThemeSeed, resolveDevTheme } from "@/lib/dev/themes";
import { isSafeId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { getPage, listPages } from "@/lib/store";
import type { PagePayload } from "@/lib/page/types";
import { availableThemes, renderContextFor, siteForOwner } from "@/lib/site/theme-config";
import { editorHomeHref } from "@/lib/http/request-surface";
import { getEditorSession, safeReturnPath } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function EditPage({
  params,
  searchParams,
}: {
  params: Promise<{ fileId: string }>;
  searchParams: Promise<{ settings?: string | string[]; site?: string | string[] }>;
}) {
  const [{ fileId }, query] = await Promise.all([params, searchParams]);
  const siteFlag = Array.isArray(query.site) ? query.site[0] : query.site;
  const session = await getEditorSession();
  const homeHref = await editorHomeHref();
  if (!session) {
    const returnTo = safeReturnPath(`/edit/${fileId}${siteFlag === "1" ? "?site=1" : ""}`);
    redirect(returnTo ? `${homeHref}?${new URLSearchParams({ return: returnTo })}` : homeHref);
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
  // The preview frame inherits this page's CSP, so its bridge script needs this request's nonce.
  const nonce = (await headers()).get("x-nonce") ?? "";
  // The site's locked theme and stored presentation (#56); sample pages use the default theme.
  const sub = session.sub;
  const [context, library] = await Promise.all([
    renderContextFor(sub, fileId),
    siteFlag === "1" ? listPages(session).catch(() => null) : Promise.resolve(null),
  ]);
  const siteId = sub ? await siteForOwner(sub) : undefined;
  const themes = context.config ? await availableThemes(siteId) : [];
  // Disk themes for the preview only (#266). Publish still uses the locked package.
  const devMock = devMockEnabled();
  const devJar = devMock ? await cookies() : null;
  const devTheme = devJar
    ? resolveDevTheme({ name: devJar.get(DEV_THEME_COOKIE)?.value ?? null, template: devJar.get(DEV_TEMPLATE_COOKIE)?.value ?? null })
    : null;
  const drift = payload.changedInDoc;
  const navigation = await getAppNavigation({ sessionSub: sub, signedIn: !payload.sample });
  const openSettings = Boolean(context.config) && query.settings === "site";
  const sitePages = library?.sample === payload.sample ? library.pages.map(({ fileId: id, title, path }) => ({ fileId: id, title, path })) : undefined;
  return (
    <>
      <PageEditor
        key={payload.page.fileId}
        initial={payload.page}
        sample={payload.sample}
        sitePages={sitePages}
        siteId={siteId}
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
        navigation={navigation}
        initialSettingsOpen={openSettings}
      />
    </>
  );
}

async function CannotOpen({ code, detail }: { code: string; detail: string }) {
  const homeHref = await editorHomeHref();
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
        <Link href={homeHref} className="mt-8 inline-block border border-ink px-4 py-2 text-sm text-ink">
          Back to pages
        </Link>
      </main>
    </>
  );
}
