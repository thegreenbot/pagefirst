"use client";

import Link from "next/link";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { NewPageForm } from "@/components/new-page-form";
import type { PageSummary } from "@/lib/page/types";
import styles from "./app-home.module.css";

const widgets = { sites: "Sites", recent: "Recent edits", actions: "Quick actions" };
type Widget = keyof typeof widgets;
const defaultOrder: Widget[] = ["sites", "recent", "actions"];
const layoutEvent = "pagefirst:dashboard-layout";
const editHref = (page: PageSummary) => `/edit/${page.fileId}?site=1`;
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function widgetOrder(value: string | null): Widget[] {
  try {
    const saved: unknown = JSON.parse(value ?? "null");
    if (Array.isArray(saved) && saved.length === defaultOrder.length && defaultOrder.every((id) => saved.includes(id))) return saved;
  } catch {
    // An older or unavailable preference falls back to the default layout.
  }
  return defaultOrder;
}

function readOrder(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(layoutEvent, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(layoutEvent, listener);
  };
}

export function HomeDashboard({ pages, site, sample, storageKey, loadError, siteError, createPage, picker }: {
  pages: PageSummary[];
  site: { hostname: string | null; homeFileId: string | null } | null;
  sample: boolean;
  storageKey: string;
  loadError: string | null;
  siteError: boolean;
  createPage: (data: FormData) => Promise<void>;
  picker: ReactNode;
}) {
  const [customizing, setCustomizing] = useState(false);
  const [dragged, setDragged] = useState<Widget | null>(null);
  const [dropTarget, setDropTarget] = useState<Widget | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [temporaryOrder, setTemporaryOrder] = useState<Widget[] | null>(null);
  const getSnapshot = useCallback(() => readOrder(storageKey), [storageKey]);
  const savedOrder = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const order = temporaryOrder ?? widgetOrder(savedOrder);
  const sorted = [...pages].sort((left, right) => (Date.parse(right.modifiedTime ?? "") || 0) - (Date.parse(left.modifiedTime ?? "") || 0));
  const recent = sorted.filter((page) => Number.isFinite(Date.parse(page.modifiedTime ?? ""))).slice(0, 3);
  const homePage = pages.find((page) => page.fileId === site?.homeFileId)
    ?? pages.find((page) => page.path === "index")
    ?? pages.find((page) => sample && page.fileId === "about")
    ?? sorted[0];
  const hasSite = sample || site !== null || pages.length > 0;

  function move(id: Widget, position: number) {
    if (position < 0 || position >= order.length || order[position] === id) return;
    const next = order.filter((widget) => widget !== id);
    next.splice(position, 0, id);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event(layoutEvent));
      setTemporaryOrder(null);
    } catch {
      setTemporaryOrder(next);
    }
    setAnnouncement(`${widgets[id]} moved to position ${position + 1} of ${order.length}.`);
  }

  const content: Record<Widget, ReactNode> = {
    sites: (
      <>
        <p className={styles.siteMetric}>{hasSite ? 1 : loadError || siteError ? "—" : 0}</p>
        {homePage ? (
          <Link href={editHref(homePage)} className={styles.siteLink}>
            <span className={`${styles.rowIcon} ${styles.siteIcon}`} aria-hidden="true" />
            <span><strong>{sample ? "Studio sample" : "My site"}</strong><small>{site?.hostname ?? `${pages.length} ${pages.length === 1 ? "page" : "pages"}`}</small></span>
            <span className={styles.rowArrow} aria-hidden="true"><i className={styles.diagonalArrow} /></span>
          </Link>
        ) : (
          <p className={styles.empty}>{loadError || siteError ? "Site pages are unavailable." : "Create a page to open your site in the editor."}</p>
        )}
      </>
    ),
    recent: recent.length ? (
      <ul className={styles.widgetRows}>
        {recent.map((page) => (
          <li key={page.fileId}>
            <Link href={editHref(page)}>
              <span className={`${styles.rowIcon} ${styles.writeIcon}`} aria-hidden="true" />
              <span><strong>{page.title}</strong><time dateTime={page.modifiedTime}>{date.format(new Date(page.modifiedTime!))}</time></span>
              <span aria-hidden="true" className={styles.rowArrow}><i className={styles.diagonalArrow} /></span>
            </Link>
          </li>
        ))}
      </ul>
    ) : <p className={styles.empty}>{loadError ? "Recent edits are unavailable." : "Recent page edits will appear here."}</p>,
    actions: (
      <div className={styles.quickActions}>
        <details id="new-page" className={styles.newPage}>
          <summary><span aria-hidden="true" className={styles.actionSymbol}>+</span> New page <span aria-hidden="true" className={styles.chevron} /></summary>
          <NewPageForm action={createPage} />
        </details>
        {picker}
        {sorted.slice(0, 2).map((page) => (
          <Link href={editHref(page)} key={page.fileId}>
            <span aria-hidden="true" className={`${styles.rowIcon} ${styles.editIcon}`} />
            <span>Edit {page.title}</span><span className={styles.rowArrow} aria-hidden="true"><i className={styles.diagonalArrow} /></span>
          </Link>
        ))}
      </div>
    ),
  };

  return (
    <main className={styles.dashboard}>
      <div className={styles.dashboardIntro}>
        <div>
          <h1>{sample ? "Sample workspace" : "Your workspace"}</h1>
          <p>{sample ? "Explore the dashboard and edit an example site." : "Open a site, pick up a recent edit, or start a new page."}</p>
        </div>
        <button
          type="button"
          className={customizing ? styles.primaryButton : styles.outlineButton}
          aria-pressed={customizing}
          onClick={() => { setCustomizing(!customizing); setAnnouncement(""); }}
        >
          {customizing ? "Done" : "Reorder widgets"}
        </button>
      </div>
      {loadError ? <p role="alert" className={styles.authError}>{loadError}</p> : null}
      {customizing ? <p className={styles.reorderHelp}>Drag a widget by its handle or use the arrow buttons to move it.</p> : null}
      <p role="status" className="sr-only">{announcement}</p>
      <div className={styles.widgets}>
        {order.map((id, index) => (
          <section
            key={id}
            id={id === "sites" ? "sites" : undefined}
            aria-labelledby={`widget-${id}`}
            className={styles.widget}
            data-drop-target={dropTarget === id || undefined}
            onDragOver={(event) => {
              if (!dragged || dragged === id) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget(id);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) && dropTarget === id) setDropTarget(null);
            }}
            onDrop={(event) => {
              if (!dragged) return;
              event.preventDefault();
              move(dragged, index);
              setDragged(null);
              setDropTarget(null);
            }}
          >
            <div className={styles.widgetHeader}>
              <h2 id={`widget-${id}`}>{widgets[id]}</h2>
              {customizing ? (
                <div className={styles.reorderControls}>
                  <button type="button" disabled={index === 0} aria-label={`Move ${widgets[id]} earlier`} onClick={() => move(id, index - 1)}><i className={styles.upArrow} /></button>
                  <button type="button" disabled={index === order.length - 1} aria-label={`Move ${widgets[id]} later`} onClick={() => move(id, index + 1)}><i className={styles.downArrow} /></button>
                  <span
                    className={styles.dragHandle}
                    aria-hidden="true"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", id);
                      setDragged(id);
                    }}
                    onDragEnd={() => { setDragged(null); setDropTarget(null); }}
                  />
                </div>
              ) : null}
            </div>
            {content[id]}
          </section>
        ))}
      </div>
      <section aria-labelledby="pages-heading" className={styles.pages}>
        <h2 id="pages-heading">All pages</h2>
        {sorted.length ? (
          <ul className={styles.pageList}>
            {sorted.map((page) => (
              <li key={page.fileId}>
                <Link href={editHref(page)}>
                  <span className={`${styles.rowIcon} ${styles.writeIcon}`} aria-hidden="true" />
                  <span><strong>{page.title}</strong><small>{page.path === "index" ? "/" : `/${page.path.replace(/^\/+/, "")}`}</small></span>
                  {page.changed ? <span className={styles.changed}>Changed in Google Docs</span> : null}
                  <span className={styles.pageEdit}>Edit<span aria-hidden="true" className={styles.diagonalArrow} /></span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className={styles.empty}>{loadError ? "Your page list is unavailable." : "No pages yet."}</p>}
      </section>
    </main>
  );
}
