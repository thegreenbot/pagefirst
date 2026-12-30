"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import type { AppNavigation } from "@/components/app-header-view";

/**
 * The editor's top bar (#411): one slim dark strip instead of the app header, so the page below
 * reads as the site. Pages toggle, breadcrumb, status, then the account menu.
 */
export type EditorMode = "edit" | "preview";
export type Device = "desktop" | "tablet" | "phone";
export const DEVICE_WIDTH: Record<Device, string> = { desktop: "100%", tablet: "768px", phone: "390px" };

export function SiteBar({
  navigation,
  title,
  pagesOpen,
  onTogglePages,
  showPages,
  status,
  action,
  mode,
  onMode,
  device,
  onDevice,
  history,
  commit,
  publish,
  onSettings,
  siteName,
}: {
  navigation: AppNavigation;
  siteName?: string;
  title: string;
  pagesOpen: boolean;
  onTogglePages: () => void;
  showPages: boolean;
  status: string;
  action?: ReactNode;
  mode: EditorMode;
  onMode: (mode: EditorMode) => void;
  device: Device;
  onDevice: (device: Device) => void;
  history: { canUndo: boolean; onUndo: () => void; canRedo: boolean; onRedo: () => void };
  commit: { dirty: boolean; busy: boolean; onCommit: () => void };
  publish: { busy: boolean; onPublish: () => void };
  onSettings: () => void;
}) {
  const ghost = "inline-flex min-h-9 items-center rounded-full px-3 text-sm text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  return (
    <header className="sticky top-0 z-30 bg-ink text-white">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
        {showPages ? (
          <button type="button" className={ghost} aria-expanded={pagesOpen} aria-controls="editor-pages-panel" onClick={onTogglePages}>
            <span aria-hidden="true" className="sm:mr-1.5">◧</span><span className="max-sm:sr-only">Pages</span>
          </button>
        ) : null}
        <Link href={navigation.homeHref} prefetch={false} className={`${ghost} max-sm:hidden`}>My sites</Link>
        {siteName ? (
          <p className="max-w-[40%] truncate rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white" title={`Editing ${siteName}`} data-active-site={siteName}>
            {siteName}
          </p>
        ) : null}
        <p className="hidden min-w-0 flex-1 truncate text-sm text-white/70 sm:block" title={title}>{title}</p>
        <span className="flex-1 sm:hidden" />
        <p role="status" aria-live="polite" className="sr-only max-w-[40%] truncate text-sm text-white/90 sm:not-sr-only">{status}</p>
        {action}
        <div role="group" aria-label="Mode" className="flex shrink-0 rounded-full bg-white/10 p-0.5 text-sm max-sm:text-xs">
          {(["edit", "preview"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => onMode(value)}
              className={`min-h-8 rounded-full px-2.5 capitalize sm:px-3 focus-visible:outline-2 focus-visible:outline-white ${mode === value ? "bg-white text-ink" : "text-white/80 hover:text-white"}`}
            >
              {value}
            </button>
          ))}
        </div>
        <button type="button" className={`${ghost} max-sm:hidden`} onClick={onSettings}>Settings</button>
        <label className="hidden shrink-0 items-center md:flex">
          <span className="sr-only">Device</span>
          <select value={device} onChange={(event) => onDevice(event.target.value as Device)} className="rounded-full bg-white/10 px-2 py-1.5 text-sm text-white">
            <option value="desktop" className="text-ink">Desktop</option>
            <option value="tablet" className="text-ink">Tablet</option>
            <option value="phone" className="text-ink">Phone</option>
          </select>
        </label>
        {mode === "edit" ? (
          <>
            <button type="button" className={`${ghost} max-md:hidden`} disabled={!history.canUndo} onClick={history.onUndo}>Undo</button>
            <button type="button" className={`${ghost} max-md:hidden`} disabled={!history.canRedo} onClick={history.onRedo}>Redo</button>
            <button type="button" className="min-h-9 shrink-0 rounded-full border border-white/40 px-3 text-sm text-white disabled:opacity-40 max-sm:hidden" disabled={!commit.dirty || commit.busy} onClick={commit.onCommit}>
              {commit.busy ? "Committing…" : "Commit"}
            </button>
          </>
        ) : null}
        <button type="button" className="min-h-9 shrink-0 rounded-full bg-green px-3 text-sm text-white disabled:opacity-40" disabled={publish.busy} onClick={publish.onPublish}>
          {publish.busy ? "Publishing…" : "Publish"}
        </button>
        <nav aria-label="App navigation" className="ml-auto flex shrink-0 items-center text-sm [&_summary]:text-white/80 [&_summary:hover]:text-white">
          <Link href="/sandbox" prefetch={false} className={`${ghost} max-sm:hidden`}>Sandbox</Link>
          {navigation.signedIn ? <AccountMenu active={navigation.active} admin={navigation.admin} showLogout={navigation.showLogout} /> : <a href={navigation.loginHref} className={ghost}>Login</a>}
        </nav>
      </div>
    </header>
  );
}
