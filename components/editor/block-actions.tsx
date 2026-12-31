"use client";

import { useEffect, useRef, useState } from "react";
import type { NodeRect } from "@/lib/editor/insertion-slots";
import type { DropTarget } from "@/lib/editor/drop-target";

type Drag = { x: number; y: number; grab: number };

const iconButton =
  "pointer-events-auto flex h-7 w-7 items-center justify-center rounded border border-rule bg-paper text-ink shadow-sm hover:bg-rule pointer-coarse:h-10 pointer-coarse:w-10";

/**
 * Controls on the selected block (#228): a grip to drag it (or to nudge it with
 * the arrow keys) and a menu with Move up, Move down, Duplicate, Delete and
 * Reorder. While dragging, the block's ghost follows the pointer and a line
 * shows where it will land; Escape or letting go over no boundary cancels.
 * Cell drops (#433) highlight the target cell instead of the sibling line.
 */
export function BlockActions({
  label,
  rect,
  resolveDrop,
  canMoveUp,
  canMoveDown,
  onMove,
  onDuplicate,
  onDelete,
  onReorder,
  onColumnLayout,
  parentOrganism,
  onDrop,
  onDragChange,
  showMenu = true,
  showGrip = true,
}: {
  label: string;
  rect: NodeRect;
  resolveDrop: (x: number, y: number) => DropTarget | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Present for top-level blocks: opens the section reorder sheet. */
  onReorder?: () => void;
  /** Present for a Columns block: opens its layout sheet. */
  onColumnLayout?: () => void;
  /** Present when an atomic component inside a wrapping organism is selected. */
  parentOrganism?: { label: string; onSelect: () => void };
  onDrop: (target: DropTarget) => void;
  onDragChange: (dragging: boolean) => void;
  /** Inner cell paragraphs hide Duplicate / Reorder; they still drag and delete. */
  showMenu?: boolean;
  /** Parent block chrome can keep its menu while the inner paragraph owns the grip. */
  showGrip?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const latest = useRef({ resolveDrop, onDrop });
  latest.current = { resolveDrop, onDrop };

  const target = drag ? resolveDrop(drag.x, drag.y) : null;

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[role=menuitem]:not([disabled])")?.focus();
  }, [open]);

  useEffect(() => {
    if (!drag) return;
    const origin = () => root.current?.getBoundingClientRect() ?? { top: 0, left: 0 };
    function finish(commit: boolean) {
      const current = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      onDragChange(false);
      if (!commit || !current) return;
      const next = latest.current.resolveDrop(current.x, current.y);
      if (next && next.kind !== "blocked") latest.current.onDrop(next);
    }
    const move = (event: PointerEvent) => {
      const box = origin();
      const next = { ...dragRef.current!, x: event.clientX - box.left, y: event.clientY - box.top };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
    // The listeners read everything else through refs.
  }, [drag === null]); // eslint-disable-line react-hooks/exhaustive-deps

  function startDrag(event: React.PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    // Focus the grip so Escape reaches this page and not the frame the text focus was in.
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    // The preview frame would swallow pointer events once the pointer leaves the grip; keep them here.
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const box = root.current?.getBoundingClientRect() ?? { top: 0, left: 0 };
    const y = event.clientY - box.top;
    const next = { x: event.clientX - box.left, y, grab: y - rect.top };
    dragRef.current = next;
    setDrag(next);
    onDragChange(true);
  }

  function closeMenu(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) requestAnimationFrame(() => menuButton.current?.focus());
  }

  function onMenuKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? [])];
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  }

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  const gripLeft = rect.left >= 32 ? rect.left - 28 : rect.left + 2;
  const menuLeft = Math.max(0, rect.right - 34);
  const item = "flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-ink hover:bg-rule focus:bg-rule focus:outline-none disabled:opacity-40 pointer-coarse:py-3";

  return (
    <div ref={root} className="pointer-events-none absolute inset-0 z-20">
      {drag ? (
        <div
          aria-hidden
          className="absolute border-2 border-dashed border-green bg-green/10 opacity-80"
          style={{ top: drag.y - drag.grab, left: rect.left, width: rect.right - rect.left, height: rect.bottom - rect.top }}
        />
      ) : null}
      {target?.kind === "sibling" ? (
        <div aria-hidden className="absolute flex h-6 -translate-y-1/2 items-center" style={{ top: target.slot.y, left: target.slot.left, width: target.slot.right - target.slot.left }}>
          <span className="h-0.5 w-full bg-green" />
          <span className="absolute left-1/2 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-green text-paper">+</span>
        </div>
      ) : null}
      {target?.kind === "cell" || target?.kind === "blocked" ? (
        <div
          aria-hidden
          className={`absolute rounded-md border-2 border-dashed ${target.kind === "blocked" ? "border-ink-soft bg-ink/5" : "border-green bg-green/15"}`}
          style={{ top: target.box.top, left: target.box.left, width: target.box.right - target.box.left, height: target.box.bottom - target.box.top }}
        >
          <span
            className={`absolute left-1/2 top-2 -translate-x-1/2 rounded-full px-2 py-0.5 text-xs font-medium ${
              target.kind === "blocked" ? "bg-ink text-paper" : "bg-green text-paper"
            }`}
          >
            {target.label}
          </span>
        </div>
      ) : null}
      {showGrip ? (
        <button
          type="button"
          className={`${iconButton} absolute cursor-grab touch-none select-none ${drag ? "cursor-grabbing" : ""}`}
          style={{ top: Math.max(0, rect.top + 2), left: gripLeft }}
          aria-label={`Move ${label}: drag, or press the up and down arrow keys`}
          onPointerDown={startDrag}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" && canMoveUp) {
              event.preventDefault();
              onMove(-1);
            } else if (event.key === "ArrowDown" && canMoveDown) {
              event.preventDefault();
              onMove(1);
            }
          }}
        >
          <span aria-hidden>⠿</span>
        </button>
      ) : null}
      {drag || !showMenu ? null : (
        <button
          ref={menuButton}
          type="button"
          className={`${iconButton} absolute`}
          style={{ top: Math.max(0, rect.top + 2), left: menuLeft }}
          aria-label={`${label} actions`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden>•••</span>
        </button>
      )}
      {open ? (
        <>
          <div aria-hidden className="pointer-events-auto fixed inset-0 z-40 bg-black/30 sm:bg-transparent" onClick={() => closeMenu(true)} />
          <div
            ref={menu}
            role="menu"
            aria-label={`${label} actions`}
            onKeyDown={onMenuKey}
            className="pointer-events-auto fixed inset-x-0 bottom-0 z-50 grid rounded-t-lg border border-rule bg-paper p-2 pb-6 shadow-lg sm:absolute sm:inset-x-auto sm:bottom-auto sm:w-48 sm:rounded-md sm:p-1.5 sm:pb-1.5"
            style={{ top: undefined, ...(typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches ? { top: Math.max(0, rect.top + 36), left: Math.max(0, menuLeft - 150) } : {}) }}
          >
            {parentOrganism ? (
              <button type="button" role="menuitem" className={item} onClick={() => choose(parentOrganism.onSelect)}>
                <span aria-hidden className="w-5 text-center text-ink-soft">↖</span>Select {parentOrganism.label}
              </button>
            ) : null}
            <button type="button" role="menuitem" className={item} disabled={!canMoveUp} onClick={() => choose(() => onMove(-1))}>
              <span aria-hidden className="w-5 text-center text-ink-soft">↑</span>Move up
            </button>
            <button type="button" role="menuitem" className={item} disabled={!canMoveDown} onClick={() => choose(() => onMove(1))}>
              <span aria-hidden className="w-5 text-center text-ink-soft">↓</span>Move down
            </button>
            {onReorder ? (
              <button type="button" role="menuitem" className={item} onClick={() => choose(onReorder)}>
                <span aria-hidden className="w-5 text-center text-ink-soft">⇅</span>Reorder…
              </button>
            ) : null}
            {onColumnLayout ? (
              <button type="button" role="menuitem" className={item} onClick={() => choose(onColumnLayout)}>
                <span aria-hidden className="w-5 text-center text-ink-soft">◫</span>Column layout…
              </button>
            ) : null}
            <button type="button" role="menuitem" className={item} onClick={() => choose(onDuplicate)}>
              <span aria-hidden className="w-5 text-center text-ink-soft">⧉</span>Duplicate
            </button>
            <button type="button" role="menuitem" className={item} onClick={() => choose(onDelete)}>
              <span aria-hidden className="w-5 text-center text-ink-soft">🗑</span>Delete
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
