"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const adminSections = [
  { href: "/admin/accounts", label: "Accounts" },
  { href: "/admin/sites", label: "Sites" },
  { href: "/admin/themes", label: "Themes" },
] as const;

export function AdminNav() {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label="System admin" className="mt-4 flex flex-wrap gap-6 border-b border-rule">
      {adminSections.map(({ href, label }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 pb-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green ${
              active ? "border-ink text-ink" : "border-transparent text-ink-soft hover:border-rule hover:text-ink"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
