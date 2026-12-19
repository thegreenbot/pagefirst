import type { Metadata } from "next";
import { canonicalUrl } from "@/lib/http/hosts";
import { requestSurface } from "@/lib/http/request-surface";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const appSurface = (await requestSurface()) === "app";
  return {
    title: "Pagefirst App",
    robots: { index: false, follow: false },
    ...(appSurface ? { alternates: { canonical: canonicalUrl("/") } } : {}),
  };
}

/**
 * The app host's `/` shows the workspace or the sign-in landing page. Marketing `/` is rewritten by the
 * proxy to the published marketing tenant (site-worker path) and never reaches
 * this page.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; return?: string | string[] }>;
}) {
  if ((await requestSurface()) === "app") {
    const { LibraryPage } = await import("@/components/library-page");
    return <LibraryPage searchParams={searchParams} />;
  }
  // Unified/marketing should have been rewritten; keep a safe library fallback.
  const { LibraryPage } = await import("@/components/library-page");
  return <LibraryPage searchParams={searchParams} />;
}
