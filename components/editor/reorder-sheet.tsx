"use client";

import { Fragment, useEffect, useRef, useState } from "react";

export type ReorderRow = { id: string; label: string; snippet: string };

/**
 * Rows with move arrows and a grip (#228). Arrows are plain buttons, so moving
 * works without dragging and with a keyboard; after a move focus stays on the
 * same control of the same row. `onMove` takes the destination index counted
 * after the row is taken out.
 */
export function ReorderList({
  rows,
  selectedId,
  onMove,
  autoFocus = false,
}: {
  rows: ReorderRow[];
  selectedId: string | null;
  onMove: (id: string, index: number) => void;
  autoFocus?: boolean;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRef<string | null>(null);
  const dragState = useRef<{ id: string; over: number | null } | null>(null);
  const latest = useRef({ rows, onMove });
  latest.current = { rows, onMove };

  useEffect(() => {
    if (!refocus.current) return;
    const key = refocus.current;
    refocus.current = null;
    const find = (name: string) => list.current?.querySelector<HTMLButtonElement>(`[data-focus="${name}"]`) ?? null;
    let target = find(key);
    // A row moved to the end has no down arrow left to press: stay on its other arrow.
    if (target?.disabled) target = find(key.endsWith(":down") ? key.replace(/:down$/, ":up") : key.replace(/:up$/, ":down"));
    target?.focus();
  }, [rows]);

  useEffect(() => {
    if (autoFocus) list.current?.querySelector<HTMLElement>("button")?.focus();
  }, [autoFocus]);

  function nudge(id: string, direction: -1 | 1, key: string) {
    const from = rows.findIndex((row) => row.id === id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= rows.length) return;
    refocus.current = key;
    onMove(id, to);
  }

  /** The boundary (0..rows) nearest the pointer. */
  function boundaryAt(y: number): number {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    let best = items.length;
    for (let i = 0; i < items.length; i += 1) {
      const box = items[i]!.getBoundingClientRect();
      if (y < box.top + box.height / 2) {
        best = i;
        break;
      }
    }
    return best;
  }

  function startDrag(event: React.PointerEvent, id: string) {
    event.preventDefault();
    dragState.current = { id, over: null };
    setDragId(id);
    const move = (e: PointerEvent) => {
      const over = boundaryAt(e.clientY);
      dragState.current = { id, over };
      setOverIndex(over);
    };
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      const state = dragState.current;
      dragState.current = null;
      setDragId(null);
      setOverIndex(null);
      if (!commit || !state || state.over === null) return;
      const from = latest.current.rows.findIndex((row) => row.id === state.id);
      const to = state.over > from ? state.over - 1 : state.over;
      if (from >= 0 && to !== from) {
        refocus.current = `${id}:grip`;
        latest.current.onMove(state.id, to);
      }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  const line = <li aria-hidden className="h-0.5 bg-green" />;
  const arrow = "flex h-10 w-10 items-center justify-center rounded border border-rule bg-paper text-ink disabled:opacity-40";

  return (
    <ul ref={list} className="grid gap-2">
          {rows.map((row, index) => (
            <Fragment key={row.id}>
              {dragId && overIndex === index ? line : null}
              <li
                data-row
                className={`flex items-center gap-2 rounded border border-rule px-3 py-2 ${row.id === dragId ? "opacity-50" : ""} ${row.id === selectedId ? "bg-rule" : "bg-paper"}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">{row.label}</p>
                  {row.snippet ? <p className="truncate text-xs text-ink-soft">{row.snippet}</p> : null}
                </div>
                <button type="button" data-focus={`${row.id}:up`} className={arrow} disabled={index === 0} aria-label={`Move ${row.label} up`} onClick={() => nudge(row.id, -1, `${row.id}:up`)}>
                  ↑
                </button>
                <button type="button" data-focus={`${row.id}:down`} className={arrow} disabled={index === rows.length - 1} aria-label={`Move ${row.label} down`} onClick={() => nudge(row.id, 1, `${row.id}:down`)}>
                  ↓
                </button>
                <button
                  type="button"
                  data-focus={`${row.id}:grip`}
                  className={`${arrow} touch-none cursor-grab`}
                  aria-label={`Drag ${row.label}, or press the up and down arrow keys`}
                  onPointerDown={(event) => startDrag(event, row.id)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      nudge(row.id, -1, `${row.id}:grip`);
                    } else if (event.key === "ArrowDown") {
                      event.preventDefault();
                      nudge(row.id, 1, `${row.id}:grip`);
                    }
                  }}
                >
                  ⠿
                </button>
              </li>
            </Fragment>
          ))}
          {dragId && overIndex === rows.length ? line : null}
    </ul>
  );
}

/** Bottom sheet around a ReorderList, for touch. */
export function ReorderSheet({
  rows,
  selectedId,
  onMove,
  onClose,
}: {
  rows: ReorderRow[];
  selectedId: string | null;
  onMove: (id: string, index: number) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-40 bg-black/30" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Reorder blocks"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-auto rounded-t-lg border border-rule bg-paper p-4 pb-8 shadow-lg"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-serif text-lg text-ink">Reorder blocks</h2>
          <button type="button" className="rounded bg-green px-4 py-2 text-sm text-paper" onClick={onClose}>
            Done
          </button>
        </div>
        <ReorderList rows={rows} selectedId={selectedId} onMove={onMove} autoFocus />
      </div>
    </>
  );
}
