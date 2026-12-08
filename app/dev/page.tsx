import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandLink } from "@/components/brand-link";
import { DevPanel } from "@/components/dev-panel";
import { SiteFooter } from "@/components/site-footer";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

/** Force mock Google states that are hard to reach with real Docs (#267). 404 unless dev-mock is on. */
export default function DevPage() {
  if (!devMockEnabled()) notFound();
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-rule bg-paper/95">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-3">
          <BrandLink />
          <nav className="flex gap-4 text-sm text-ink-soft">
            <Link href="/" className="shrink-0 hover:text-ink">
              Pages
            </Link>
            <span className="shrink-0 text-ink">Dev panel</span>
          </nav>
        </div>
      </header>
      <main>
        <div className="mx-auto max-w-3xl px-5 pt-8">
          <h1 className="font-serif text-3xl tracking-tight text-ink">Dev panel</h1>
        </div>
        <DevPanel />
      </main>
      <SiteFooter />
    </>
  );
}
