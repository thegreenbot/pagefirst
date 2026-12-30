"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { clampY, nearestSide, parsePosition, MARGIN, type ChipPosition, type Dock } from "@/lib/editor/chip-position";

export type { Dock };

const STORAGE_KEY = "pagefirst.editor-chip";
const DRAG_THRESHOLD = 6;
const NUDGE = 24;
const DEFAULT_POSITION: ChipPosition = { side: "right", y: 72 };

function loadPosition(): ChipPosition | null {
  try {
    return parsePosition(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function savePosition(position: ChipPosition) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(position));
  } catch {
    // Storage can be blocked; the chip still works for this visit.
  }
}

function visibleBottom(): number {
  const viewport = window.visualViewport;
  return viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
}

/**
 * The movable Editor chip (#230). It floats at the upper right, opens a menu that
 * faces into the page, can be dragged to either side (it snaps on release and
 * remembers where it was left) and stays above the software keyboard. Keyboard:
 * Enter/Space opens, Escape closes and returns focus, and Alt + arrows move the
 * chip (left/right switch the dock edge, up/down nudge it).
 */
export function EditorChip({
  label = "Editor",
  quiet = false,
  rememberPosition = true,
  children,
}: {
  label?: string;
  /** Dim the chip while the author is typing so the canvas stays quieter. */
  quiet?: boolean;
  rememberPosition?: boolean;
  /** Menu content; receives `close` so an action can dismiss the menu. `dock` and `setDock` let the menu offer an edge switch. */
  children: (api: { close: () => void; dock: Dock; setDock: (side: Dock) => void }) => ReactNode;
}) {
  const [position, setPosition] = useState<ChipPosition>(DEFAULT_POSITION);
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [bottom, setBottom] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ id: number; startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const positionRef = useRef(position);
  positionRef.current = position;

  useLayoutEffect(() => {
    if (!rememberPosition) return;
    const saved = loadPosition();
    if (saved) setPosition(saved);
  }, [rememberPosition]);

  // Follow the keyboard: keep the chip inside the visual viewport.
  useEffect(() => {
    const update = () => setBottom(visibleBottom());
    update();
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const height = () => root.current?.getBoundingClientRect().height ?? 40;
  const limit = bottom ?? (typeof window === "undefined" ? 800 : window.innerHeight);
  const y = clampY(position.y, height(), limit);

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) requestAnimationFrame(() => button.current?.focus());
  }, []);

  function move(next: ChipPosition) {
    const clamped = { side: next.side, y: clampY(next.y, height(), visibleBottom()) };
    setPosition(clamped);
    if (rememberPosition) savePosition(clamped);
  }

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("button:not(:disabled), [role=menuitem]:not(:disabled)")?.focus();
  }, [open]);

  // Escape closes the menu wherever focus is (it can sit on the trigger or, after a selection, elsewhere).
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  function onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    const rect = root.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, dx: event.clientX - rect.left, dy: event.clientY - rect.top, moved: false };
  }

  function onPointerMove(event: React.PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    if (!g.moved && Math.hypot(event.clientX - g.startX, event.clientY - g.startY) < DRAG_THRESHOLD) return;
    if (!g.moved) {
      g.moved = true;
      setOpen(false);
    }
    setLive({ x: event.clientX - g.dx, y: clampY(event.clientY - g.dy, height(), visibleBottom()) });
  }

  function finish(event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    gesture.current = null;
    if (!g.moved) return;
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 0);
    const rect = root.current?.getBoundingClientRect();
    setLive(null);
    if (cancelled || !rect) return;
    move({ side: nearestSide(event.clientX - g.dx + rect.width / 2, window.innerWidth), y: event.clientY - g.dy });
  }

  function onButtonKey(event: React.KeyboardEvent) {
    if (!event.altKey) return;
    const current = positionRef.current;
    if (event.key === "ArrowLeft") move({ ...current, side: "left" });
    else if (event.key === "ArrowRight") move({ ...current, side: "right" });
    else if (event.key === "ArrowUp") move({ ...current, y: current.y - NUDGE });
    else if (event.key === "ArrowDown") move({ ...current, y: current.y + NUDGE });
    else return;
    event.preventDefault();
  }

  function onMenuKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  const lowerHalf = y + height() / 2 > limit / 2;
  const side = position.side;
  const style: React.CSSProperties = live
    ? { left: live.x, top: live.y }
    : side === "right"
      ? { right: MARGIN, top: y }
      : { left: MARGIN, top: y };

  return (
    <>
      {open ? <div aria-hidden className="fixed inset-0 z-30" onClick={() => close(false)} /> : null}
      <div ref={root} className={`fixed ${open ? "z-30" : "z-[25]"}`} style={style} data-dock={side}>
        <button
          ref={button}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
          className={`flex touch-none select-none items-center gap-2 rounded-full border px-4 py-2 text-sm transition-opacity pointer-coarse:py-3 ${
            quiet && !open
              ? "border-rule/60 bg-green/70 text-paper/90 opacity-55 shadow-sm hover:opacity-100 focus:opacity-100"
              : "border-rule bg-green text-paper shadow-lg"
          }`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => finish(event, false)}
          onPointerCancel={(event) => finish(event, true)}
          onKeyDown={onButtonKey}
          onClick={() => {
            if (suppressClick.current) return;
            setOpen((value) => !value);
          }}
        >
          <span aria-hidden>✎</span>
          {label}
        </button>
        {open && !live ? (
          <div
            ref={menu}
            role="menu"
            aria-label="Editor menu"
            onKeyDown={onMenuKey}
            className={`absolute max-h-[70vh] w-72 max-w-[calc(100vw-1rem)] overflow-auto rounded-md border border-rule bg-paper p-1.5 text-ink shadow-lg ${side === "right" ? "right-0" : "left-0"} ${
              lowerHalf ? "bottom-full mb-2" : "top-full mt-2"
            }`}
          >
            {children({ close, dock: side, setDock: (next) => move({ ...positionRef.current, side: next }) })}
          </div>
        ) : null}
      </div>
    </>
  );
}

/** One row of the Editor menu. Disabled rows say why, so availability is clear for the current selection. */
export function ChipItem({
  label,
  hint,
  disabled,
  expanded,
  onSelect,
}: {
  label: string;
  hint?: string;
  disabled?: boolean;
  expanded?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      aria-expanded={expanded}
      className="grid w-full gap-0.5 rounded px-3 py-2 text-left text-sm hover:bg-rule focus:bg-rule focus:outline-none disabled:opacity-50 pointer-coarse:py-3"
      onClick={onSelect}
    >
      <span>{label}</span>
      {hint ? <span className="text-xs text-ink-soft">{hint}</span> : null}
    </button>
  );
}
