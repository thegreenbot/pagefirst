import type { Metadata } from "next";
import { LibraryPage } from "@/components/library-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Workspace · Pagefirst",
  robots: { index: false, follow: false },
};

/** Editor workspace on a single host. The app host redirects this path to `/`. */
export default function LibraryRoute({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; demo?: string }>;
}) {
  return <LibraryPage searchParams={searchParams} />;
}
