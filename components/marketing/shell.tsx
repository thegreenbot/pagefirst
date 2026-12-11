import Link from "next/link";
import { editorCtaHref } from "@/lib/http/request-surface";

function Cta({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  if (href.startsWith("/")) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} className={className}>
      {children}
    </a>
  );
}

/** Public-site header. It does not read a session. */
export async function MarketingHeader({ cta = true }: { cta?: boolean }) {
  const editor = await editorCtaHref();
  return (
    <header className="sticky top-0 z-10 border-b border-rule bg-paper/95">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
        <Link href="/" className="inline-flex shrink-0 items-center gap-2 text-ink">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark.png" alt="" width={28} height={28} className="h-7 w-7" decoding="async" />
          <span className="font-serif text-lg tracking-tight">pagefirst</span>
        </Link>
        <nav className="flex items-center gap-4 text-sm text-ink-soft" aria-label="Marketing">
          <Link href="/pricing" className="hover:text-ink">
            Pricing
          </Link>
          <Link href="/docs" className="hover:text-ink">
            Docs
          </Link>
          {cta ? (
            <Cta href={editor} className="shrink-0 whitespace-nowrap border border-ink px-3 py-1.5 text-ink hover:bg-ink hover:text-paper">
              Open the editor
            </Cta>
          ) : null}
        </nav>
      </div>
    </header>
  );
}

/** Public-site footer. Legal URLs stay /privacy and /terms. */
export async function MarketingFooter() {
  const editor = await editorCtaHref();
  return (
    <footer className="border-t border-rule bg-paper" aria-label="Site">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-6 text-sm text-ink-soft">
        <nav className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Marketing">
          <Link href="/pricing" className="hover:text-ink">
            Pricing
          </Link>
          <Link href="/docs" className="hover:text-ink">
            Docs
          </Link>
          <Link href="/privacy" className="hover:text-ink">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-ink">
            Terms
          </Link>
          <Cta href={editor} className="hover:text-ink">
            Open the editor
          </Cta>
        </nav>
        <p>Pagefirst</p>
      </div>
    </footer>
  );
}

export async function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <MarketingHeader />
      {children}
      <MarketingFooter />
    </>
  );
}
