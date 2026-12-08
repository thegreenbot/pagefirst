import type { Metadata } from "next";
import { MarketingHome } from "@/components/marketing/home";
import { canonicalUrl } from "@/lib/http/hosts";
import { requestSurface } from "@/lib/http/request-surface";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const surface = await requestSurface();
  if (surface === "app") {
    return { title: "Pages · Pagefirst", robots: { index: false, follow: false } };
  }
  return {
    title: "Pagefirst",
    description: "Edit a page in the browser, commit it to a Google Doc, and publish a static snapshot.",
    alternates: { canonical: canonicalUrl("/") },
  };
}

/**
 * Apex and single-host `/` is the marketing landing. The app host's `/` is the
 * page library (same component as `/library`). OAuth `?google=` is redirected
 * to that library by the proxy before this renders.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[] }>;
}) {
  if ((await requestSurface()) === "app") {
    const { LibraryPage } = await import("@/components/library-page");
    return <LibraryPage searchParams={searchParams} />;
  }
  return <MarketingHome />;
}
