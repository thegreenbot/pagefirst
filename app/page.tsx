import type { Metadata } from "next";
import { LibraryPage } from "@/components/library-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pagefirst App",
  robots: { index: false, follow: false },
};

/** App home: shows the signed-in dashboard/workspace or the sign-in landing page. */
export default function Home({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; return?: string | string[]; view?: string | string[] }>;
}) {
  return <LibraryPage searchParams={searchParams} />;
}
