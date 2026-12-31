"use client";

import { useEffect, useRef, useState } from "react";
import type { InsertionSlot } from "@/lib/editor/insertion-slots";
import { INSERT_MENU_OFFSET } from "@/lib/editor/insertion-hit";

export type InsertKind = "text" | "heading" | "list" | "hero" | "columns" | "cards" | "data-table" | "image";

const workspaceChoices: { kind: InsertKind; label: string; icon: string }[] = [
  { kind: "text", label: "Text", icon: "T" },
  { kind: "hero", label: "Hero", icon: "▭" },
  { kind: "columns", label: "Columns", icon: "◫" },
  { kind: "cards", label: "Cards", icon: "☰" },
  { kind: "data-table", label: "Data table", icon: "▦" },
  { kind: "image", label: "Image", icon: "▧" },
];

/** Cell menus stay on Prose: blocks cannot nest inside a Columns cell. */
const cellChoices: { kind: InsertKind; label: string; icon: string }[] = [
  { kind: "text", label: "Text", icon: "T" },
  { kind: "heading", label: "Heading", icon: "H" },
  { kind: "list", label: "List", icon: "•" },
  { kind: "image", label: "Image", icon: "▧" },
];

/** Image is offered in the workspace and the sandbox alike (#353). */
export function insertChoices() {
  return workspaceChoices;
}

export function cellInsertChoices() {
  return cellChoices;
}

/**
 * Contextual block insertion (#226). A plus sits on every boundary between
 * blocks, revealed when the pointer is next to the boundary or the plus has
 * keyboard focus. On touch it stays hidden until the pointer nears a boundary
 * (or the plus is focused), so the canvas stays quiet. It opens a flyout
 * anchored to the boundary, or a bottom sheet on a phone. Escape restores focus
 * to the plus.
 *
 * The button's hit box is a square larger than the visible green mark (#432):
 * 40×40 on a fine pointer and 44×44 on a coarse pointer. The slot row stays
 * pointer-events-none so the extra hit area does not swallow neighbouring copy.
 */
export function InsertionLayer({
  slots,
  nearKey,
  onInsert,
}: {
  slots: InsertionSlot[];
  /** The boundary the pointer is next to, if any. */
  nearKey: string | null;
  onInsert: (slot: InsertionSlot, kind: InsertKind) => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const menuRef = useRef<HTMLDivElement>(null);
  const open = slots.find((slot) => slot.key === openKey) ?? null;

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [open?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  function close(returnFocus: boolean) {
    const key = openKey;
    setOpenKey(null);
    if (returnFocus && key) requestAnimationFrame(() => triggers.current.get(key)?.focus());
  }

  function onMenuKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {slots.map((slot) => {
        const active = slot.key === openKey;
        const revealed = active || slot.key === nearKey || Boolean(slot.cell && slot.cell.primary !== false);
        return (
          <div
            key={slot.key}
            className={`pointer-events-none absolute flex h-10 -translate-y-1/2 items-center justify-center pointer-coarse:h-11 pointer-coarse:justify-end pointer-coarse:pr-12 ${
              revealed ? "opacity-100" : "opacity-0 focus-within:opacity-100"
            }`}
            style={{ top: slot.y, left: slot.left, width: Math.max(0, slot.right - slot.left) }}
          >
            <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-green" />
            <button
              type="button"
              ref={(node) => {
                if (node) triggers.current.set(slot.key, node);
                else triggers.current.delete(slot.key);
              }}
              aria-label={slot.label}
              aria-haspopup="menu"
              aria-expanded={active}
              className={`group relative flex h-10 w-10 cursor-pointer items-center justify-center bg-transparent hover:bg-green/10 focus-visible:pointer-events-auto focus-visible:bg-green/10 focus-visible:outline-none pointer-coarse:h-11 pointer-coarse:w-11 pointer-coarse:translate-x-2 ${
                revealed ? "pointer-events-auto" : "pointer-events-none"
              }`}
              onClick={() => setOpenKey(active ? null : slot.key)}
            >
              <span
                aria-hidden
                className="flex h-7 w-7 items-center justify-center rounded-full bg-green text-base leading-none text-paper shadow-sm pointer-coarse:h-8 pointer-coarse:w-8 group-hover:bg-green group-hover:motion-safe:scale-105 group-active:motion-safe:scale-95 group-focus-visible:outline-none group-focus-visible:ring-2 group-focus-visible:ring-green group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-paper"
              >
                +
              </span>
            </button>
          </div>
        );
      })}
      {open ? (
        <>
          <div
            aria-hidden
            className="pointer-events-auto fixed inset-0 z-40 bg-black/30 sm:bg-transparent"
            onClick={() => close(true)}
          />
          <div
            ref={menuRef}
            role="menu"
            aria-label={open.cell ? "Insert into column" : "Insert a block"}
            onKeyDown={onMenuKey}
            className="pointer-events-auto fixed inset-x-0 bottom-0 z-50 grid gap-1 rounded-t-lg border border-rule bg-paper p-3 pb-6 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-[max(0.5rem,calc(var(--pf-cx)-6rem))] sm:top-[calc(var(--pf-y)+var(--pf-menu-offset))] sm:w-48 sm:rounded-md sm:p-1.5"
            style={
              {
                "--pf-y": `${open.y}px`,
                "--pf-cx": `${(open.left + open.right) / 2}px`,
                "--pf-menu-offset": `${INSERT_MENU_OFFSET}px`,
              } as React.CSSProperties
            }
          >
            {(open.cell ? cellInsertChoices() : insertChoices()).map((choice) => (
              <button
                key={choice.kind}
                type="button"
                role="menuitem"
                className="flex items-center gap-3 rounded px-3 py-3 text-left text-sm text-ink hover:bg-rule focus:bg-rule focus:outline-none sm:py-2"
                onClick={() => {
                  setOpenKey(null);
                  onInsert(open, choice.kind);
                }}
              >
                <span aria-hidden className="w-5 text-center text-ink-soft">
                  {choice.icon}
                </span>
                {choice.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
