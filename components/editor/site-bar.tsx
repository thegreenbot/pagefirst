"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import type { AppNavigation } from "@/components/app-header-view";

/**
 * The editor's top bar (#411): one slim dark strip instead of the app header, so the page below
 * reads as the site. Pages toggle, breadcrumb, status, then the account menu.
 */
export function SiteBar({
  navigation,
  title,
  pagesOpen,
  onTogglePages,
  showPages,
  status,
  action,
}: {
  navigation: AppNavigation;
  title: string;
  pagesOpen: boolean;
  onTogglePages: () => void;
  showPages: boolean;
  status: string;
  action?: ReactNode;
}) {
  const ghost = "inline-flex min-h-9 items-center rounded-full px-3 text-sm text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  return (
    <header className="sticky top-0 z-30 bg-ink text-white">
      <div className="flex items-center gap-2 px-3 py-1.5">
        {showPages ? (
          <button type="button" className={ghost} aria-expanded={pagesOpen} aria-controls="editor-pages-panel" onClick={onTogglePages}>
            <span aria-hidden="true" className="mr-1.5">◧</span>Pages
          </button>
        ) : null}
        <Link href={navigation.homeHref} prefetch={false} className={ghost}>My sites</Link>
        <p className="min-w-0 flex-1 truncate text-sm text-white/70" title={title}>{title}</p>
        <p role="status" aria-live="polite" className="max-w-[40%] truncate text-sm text-white/90">{status}</p>
        {action}
        <nav aria-label="App navigation" className="flex shrink-0 items-center text-sm [&_summary]:text-white/80 [&_summary:hover]:text-white">
          <Link href="/sandbox" prefetch={false} className={ghost}>Sandbox</Link>
          {navigation.signedIn ? <AccountMenu active={navigation.active} admin={navigation.admin} showLogout={navigation.showLogout} /> : <a href={navigation.loginHref} className={ghost}>Login</a>}
        </nav>
      </div>
    </header>
  );
}
