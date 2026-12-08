import Link from "next/link";
import { BrandLink } from "@/components/brand-link";
import { editorHomeHref } from "@/lib/http/request-surface";
import { isSystemAdmin } from "@/lib/admin/system";
import { getSessionSub } from "@/lib/session";

/** Editor chrome. Plan is not linked from here; it stays on the app host at /plan. */
export async function AppHeader({ active }: { active?: "pages" | "orgs" | "speed" | "dev" }) {
  const home = await editorHomeHref();
  const admin = isSystemAdmin(await getSessionSub().catch(() => null));
  const item = (href: string, label: string, current: boolean) => (
    <Link href={href} className={current ? "shrink-0 text-ink" : "shrink-0 hover:text-ink"}>
      {label}
    </Link>
  );
  return (
    <header className="sticky top-0 z-10 border-b border-rule bg-paper/95">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3">
        <BrandLink href={home} />
        <nav className="flex gap-4 text-sm text-ink-soft" aria-label="Editor">
          {item(home, "Pages", active === "pages")}
          {item("/orgs", "Organizations", active === "orgs")}
          {item("/site/speed", "Speed", active === "speed")}
          {active === "dev" ? <span className="shrink-0 text-ink">Dev panel</span> : null}
          {admin ? (
            <Link href="/admin/themes" className="shrink-0 hover:text-ink">
              Admin
            </Link>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
