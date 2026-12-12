"use client";

import { Analytics } from "@vercel/analytics/next";
import { usePathname } from "next/navigation";

export function AppAnalytics() {
  const pathname = usePathname();
  if (pathname === "/sandbox") return null;
  // Also filter client-side navigation after the analytics script has loaded.
  return <Analytics beforeSend={(event) => new URL(event.url).pathname === "/sandbox" ? null : event} />;
}
