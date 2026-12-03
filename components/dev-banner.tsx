import Link from "next/link";
import { DevThemeSwitcher } from "@/components/dev-theme-live";
import { devMockEnabled } from "@/lib/dev/mode";

/** A thin strip on every page while the mocked Google backend is in use (#260), so it is never mistaken for real data. */
export function DevBanner() {
  if (!devMockEnabled()) return null;
  return (
    <div role="status" className="bg-ink px-4 py-1 text-center text-xs text-paper">
      Local mock: pages live in memory and nothing is sent to Google.{" "}
      <Link href="/dev" className="underline underline-offset-2">
        Dev panel
      </Link>
      {" · "}
      <form action="/api/dev/reset" method="post" className="inline">
        <button type="submit" className="underline underline-offset-2">
          Sign out / reset
        </button>
      </form>
      <DevThemeSwitcher />
    </div>
  );
}
