import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";

export function SignedOutLibrary({ loginHref, googleError }: { loginHref: string; googleError?: string }) {
  const loginError = googleError === "unconfigured"
    ? "Sign-in is unavailable on this instance. You can still try the sandbox."
    : googleError === "error"
      ? "Sign-in did not finish. Please try again."
      : null;

  return (
    <>
      <main className="mx-auto max-w-5xl px-5 py-14 sm:py-24">
        <h1 className="max-w-3xl font-serif text-5xl leading-none tracking-tight text-ink sm:text-7xl">
          Turn Google Docs into web pages.
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-soft">
          Edit your page in a live preview, save changes back to your Google Doc, and publish when it&apos;s ready.
        </p>
        {loginError && (
          <p role="alert" className="mt-6 max-w-xl border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
            {loginError}
          </p>
        )}
        <div id="login" className="mt-8 flex scroll-mt-24 flex-wrap gap-3">
          <a
            href={loginHref}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-green px-5 font-semibold text-white hover:bg-green/90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green"
          >
            Log in with Google
          </a>
          <Link
            href="/sandbox"
            prefetch={false}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-green px-5 font-semibold text-green hover:bg-green-soft focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green"
          >
            Try Sandbox
          </Link>
        </div>
        <p className="mt-7 text-sm text-ink-soft">
          <a href="https://www.pagefirst.io" className="font-medium text-green underline underline-offset-4">
            Visit the Pagefirst website for product details, docs, and pricing
          </a>
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
