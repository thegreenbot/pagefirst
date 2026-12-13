"use client";

import Link from "next/link";
import { useRef } from "react";
import type { AppNavigation } from "@/components/app-header-view";

const accountLinks = [
  { href: "/plan", label: "Plan", route: "plan" },
  { href: "/orgs", label: "Organizations", route: "orgs" },
  { href: "/site/speed", label: "Site speed", route: "speed" },
] as const;

const item = "block w-full rounded-sm px-3 py-2 text-left leading-6 hover:bg-paper-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-green";

export function AccountMenu({ active, admin, showLogout }: Pick<AppNavigation, "active" | "admin" | "showLogout">) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  function close() {
    if (disclosure.current) disclosure.current.open = false;
  }

  return (
    <details
      ref={disclosure}
      className="group relative text-ink"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.stopPropagation();
          close();
          trigger.current?.focus();
        }
      }}
    >
      <summary
        ref={trigger}
        className="flex min-h-10 cursor-pointer list-none items-center gap-2 whitespace-nowrap rounded-sm px-2 font-medium hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green [&::-webkit-details-marker]:hidden"
      >
        My Account
        <span aria-hidden="true" className="size-1.5 rotate-45 border-b border-r border-current group-open:rotate-225" />
      </summary>
      <div className="absolute right-0 mt-1 min-w-48 max-w-[calc(100vw-2rem)] rounded-sm border border-rule bg-paper p-1 shadow-lg">
        {accountLinks.map(({ href, label, route }) => (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={active === route ? "page" : undefined}
            className={item}
            onClick={close}
          >
            {label}
          </Link>
        ))}
        {admin ? (
          <Link href="/admin/themes" prefetch={false} aria-current={active === "admin" ? "page" : undefined} className={item} onClick={close}>
            Admin
          </Link>
        ) : null}
        {showLogout ? (
          <div className="mt-1 border-t border-rule pt-1">
            <form action="/api/auth/logout" method="post">
              <button type="submit" className={item}>Logout</button>
            </form>
            <form action="/api/auth/disconnect" method="post">
              <button type="submit" className={item}>Sign out everywhere</button>
            </form>
          </div>
        ) : null}
      </div>
    </details>
  );
}
