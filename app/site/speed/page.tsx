import type { Metadata } from "next";
import { AppHeader } from "@/components/app-header";
import { SpeedReport } from "@/components/speed-report";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function SpeedPage() {
  return (
    <>
      <AppHeader active="speed" />
      <main><SpeedReport /></main>
    </>
  );
}
