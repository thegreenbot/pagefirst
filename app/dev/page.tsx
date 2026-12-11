import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { DevPanel } from "@/components/dev-panel";
import { SiteFooter } from "@/components/site-footer";
import { devMockEnabled } from "@/lib/dev/mode";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";

/** Force mock Google states that are hard to reach with real Docs (#267). 404 unless dev-mock is on. */
export default function DevPage() {
  if (!devMockEnabled()) notFound();
  return (
    <>
      <AppHeader active="dev" />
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
