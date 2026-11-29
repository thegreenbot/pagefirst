import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PageEditor } from "@/components/editor/page-editor";
import { isSafeId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { getPage } from "@/lib/store";
import type { PagePayload } from "@/lib/page/types";
import { availableThemes, renderContextFor, siteForOwner } from "@/lib/site/theme-config";
import { getSessionSub } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function EditPage({
  params,
}: {
  params: Promise<{ fileId: string }>;
}) {
  const { fileId } = await params;
  if (!isSafeId(fileId)) notFound();
  let payload: PagePayload | null;
  try {
    payload = await getPage(fileId);
  } catch (error) {
    // Say what Google answered instead of a bare error page, e.g. a Doc this account has not opened with the app (#15).
    if (error instanceof ServiceError) return <CannotOpen code={error.code} detail={error.message} />;
    throw error;
  }
  if (!payload) return <CannotOpen code="not_found" detail="Page not found" />;
  // The preview frame inherits this page's CSP, so its bridge script needs this request's nonce.
  const nonce = (await headers()).get("x-nonce") ?? "";
  // The site's locked theme and stored presentation (#56); sample pages use the default theme.
  const sub = payload.sample ? null : await getSessionSub();
  const context = await renderContextFor(sub, fileId);
  const themes = context.config ? await availableThemes(sub ? await siteForOwner(sub) : undefined) : [];
  const drift = payload.changedInDoc;
  return (
    <>
      <PageEditor
        key={payload.page.fileId}
        initial={payload.page}
        sample={payload.sample}
        theme={context.theme}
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
      />
    </>
  );
}

function CannotOpen({ code, detail }: { code: string; detail: string }) {
  return (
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
  );
}
