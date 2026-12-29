import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { OneDriveSpikePanel } from "@/components/onedrive-spike-panel";
import { SiteFooter } from "@/components/site-footer";
import { getOneDriveSpikeConfig } from "@/lib/onedrive/spike-config";

export const metadata: Metadata = {
  title: "OneDrive staging spike — Pagefirst",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Gated staging harness for Microsoft OneDrive spike (#324, #344–#349). 404 in production or when disabled. */
export default function OneDriveSpikePage() {
  const config = getOneDriveSpikeConfig();
  if (!config.enabled) notFound();
  return (
    <>
      <AppHeader />
      <main>
        <div className="mx-auto max-w-4xl px-5 pt-8">
          <h1 className="font-serif text-3xl tracking-tight text-ink">OneDrive staging spike</h1>
          <p className="mt-2 text-sm text-ink-soft">
            Verification harness for <code className="text-ink">#324</code> (<code className="text-ink">#344</code>–<code className="text-ink">#349</code>). Always disabled on Vercel production; never displays raw tokens by default.
          </p>
        </div>
        <OneDriveSpikePanel config={config} />
      </main>
      <SiteFooter />
    </>
  );
}
