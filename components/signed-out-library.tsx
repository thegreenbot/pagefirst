import { SiteFooter } from "@/components/site-footer";

export function SignedOutLibrary({ loginHref, googleError }: { loginHref: string; googleError?: string }) {
  return (
    <>
      <main className="mx-auto max-w-2xl px-5 py-24">
        <h1 className="font-serif text-3xl tracking-tight text-ink">Sign in to Pagefirst</h1>
        {googleError === "unconfigured" || googleError === "error" ? (
          <p role="alert" className="mt-4 text-sm text-ink-soft">
            {googleError === "unconfigured" ? "Google sign-in is unavailable." : "Google sign-in failed. Please try again."}
          </p>
        ) : null}
        <a id="login" href={loginHref} className="mt-6 inline-block border border-ink bg-ink px-4 py-2 text-sm text-paper">
          Sign in with Google
        </a>
      </main>
      <SiteFooter />
    </>
  );
}
