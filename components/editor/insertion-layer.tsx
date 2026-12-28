"use client";

import { useEffect, useRef, useState } from "react";
import type { InsertionSlot } from "@/lib/editor/insertion-slots";

export type InsertKind = "text" | "heading" | "list" | "hero" | "columns" | "cards" | "image";

const workspaceChoices: { kind: InsertKind; label: string; icon: string }[] = [
  { kind: "text", label: "Text", icon: "T" },
  { kind: "hero", label: "Hero", icon: "▭" },
  { kind: "columns", label: "Columns", icon: "◫" },
  { kind: "cards", label: "Cards", icon: "☰" },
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
    <div className="pointer-events-none absolute inset-0">
      {slots.map((slot) => {
        const active = slot.key === openKey;
        return (
          <div
            key={slot.key}
            className={`pointer-events-none absolute flex h-6 -translate-y-1/2 items-center justify-center pointer-coarse:h-9 pointer-coarse:justify-end pointer-coarse:pr-1 ${
              active || slot.key === nearKey || slot.cell ? "opacity-100" : "opacity-0 focus-within:opacity-100"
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
              className={`relative flex h-6 w-6 items-center justify-center rounded-full bg-green text-base leading-none text-paper pointer-coarse:pointer-events-auto pointer-coarse:h-8 pointer-coarse:w-8 ${
                active || slot.key === nearKey || slot.cell ? "pointer-events-auto" : "pointer-events-none"
              }`}
              onClick={() => setOpenKey(active ? null : slot.key)}
            >
              +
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
            className="pointer-events-auto fixed inset-x-0 bottom-0 z-50 grid gap-1 rounded-t-lg border border-rule bg-paper p-3 pb-6 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-[max(0.5rem,calc(var(--pf-cx)-6rem))] sm:top-[calc(var(--pf-y)+1rem)] sm:w-48 sm:rounded-md sm:p-1.5"
            style={
              {
                "--pf-y": `${open.y}px`,
                "--pf-cx": `${(open.left + open.right) / 2}px`,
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
