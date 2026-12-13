import type { Metadata } from "next";
import { LibraryPage } from "@/components/library-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pages · Pagefirst",
  robots: { index: false, follow: false },
};

/** Editor library on a single host. The app host redirects this path to `/`. */
export default function LibraryRoute({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; return?: string | string[] }>;
}) {
  return <LibraryPage searchParams={searchParams} />;
}
