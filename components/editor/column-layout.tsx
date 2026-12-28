"use client";

import { useEffect, useRef, useState } from "react";
import type { Block } from "@/lib/page/types";
import type { Box } from "@/lib/editor/insertion-slots";
import { MIN_WIDTH, dragDivider, equalWidths, identity, readLayout, setWidth, stackFromCells, stackedCells, writeLayout, type ColumnLayout } from "@/lib/page/columns";
import { nodeSnippet } from "@/lib/editor/reorder";
import { ReorderList } from "@/components/editor/reorder-sheet";

const buttonClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50 pointer-coarse:py-2.5";

/** Reads a block's layout and rewrites its options; `merge` joins an edit to the previous one in a drag. */
export type SetOptions = (options: string[], merge: boolean) => void;

export function layoutOf(block: Block): { layout: ColumnLayout; rest: string[]; count: number } {
  const count = block.rows.length === 1 ? (block.rows[0]?.length ?? 0) : 0;
  const { layout, rest } = readLayout(block.options, Math.max(count, 2));
  return { layout: count >= 2 ? layout : { widths: equalWidths(2), order: identity(2), stack: identity(2) }, rest, count };
}

/**
 * Dividers between the cells of the selected Columns block (#229). Dragging
 * resizes live (labels follow), snapping near common ratios; arrow keys nudge a
 * divider by 1% (5% with Shift). Hidden when the columns are stacked.
 */
export function ColumnDividers({
  block,
  rect,
  onSet,
}: {
  block: Block;
  rect: { left: number; right: number; top: number; bottom: number; cells?: Box[] };
  onSet: SetOptions;
}) {
  const { layout, rest, count } = layoutOf(block);
  const root = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const joined = useRef(false);
  const live = useRef({ layout, rest, block });
  live.current = { layout, rest, block };
  const cells = rect.cells;
  // Cells that sit on top of each other (the theme stacks them at this width) have no dividers.
  const sideBySide = !!cells && cells.length === count && count >= 2 && cells.every((cell, i) => i === 0 || cell.left >= cells[i - 1]!.right - 1);

  useEffect(() => {
    if (active === null) return;
    const index = active;
    const move = (event: PointerEvent) => {
      const bounds = root.current?.getBoundingClientRect();
      if (!bounds) return;
      const width = rect.right - rect.left;
      if (width <= 0) return;
      const percent = ((event.clientX - bounds.left - rect.left) / width) * 100;
      const next = dragDivider(live.current.layout.widths, index, percent);
      if (next.join() === live.current.layout.widths.join()) return;
      // Every move after the first joins it, so the whole drag is one undo step.
      onSet(writeLayout(live.current.rest, { ...live.current.layout, widths: next }), joined.current);
      joined.current = true;
    };
    const end = () => setActive(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [active, rect.left, rect.right, onSet]);

  if (!sideBySide || !cells) return null;
  const labels = layout.widths.map((w) => `${w}%`).join(" | ");

  return (
    <div ref={root} className="pointer-events-none absolute inset-0 z-20">
      {active !== null ? (
        // A shield over the preview frame: the frame would swallow the pointer once it leaves the divider.
        <div aria-hidden className="pointer-events-auto absolute inset-0 cursor-col-resize" />
      ) : null}
      {active !== null ? (
        <p className="absolute rounded bg-ink px-2 py-0.5 text-xs text-paper" style={{ top: Math.max(0, rect.top - 24), left: rect.left }} role="status">
          {labels}
        </p>
      ) : null}
      {cells.slice(0, -1).map((cell, i) => {
        const x = (cell.right + cells[i + 1]!.left) / 2;
        return (
          <div
            key={i}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize columns ${i + 1} and ${i + 2}`}
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={100 - MIN_WIDTH}
            aria-valuenow={layout.widths[i]}
            aria-valuetext={labels}
            tabIndex={0}
            className="pointer-events-auto absolute flex w-4 -translate-x-1/2 cursor-col-resize touch-none items-center justify-center pointer-coarse:w-8"
            style={{ left: x, top: rect.top, height: rect.bottom - rect.top }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus({ preventScroll: true });
              joined.current = false;
              setActive(i);
            }}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 5 : 1;
              const delta = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
              if (!delta) return;
              event.preventDefault();
              const next = dragDivider(layout.widths, i, layout.widths.slice(0, i + 1).reduce((a, b) => a + b, 0) + delta, false);
              if (next.join() !== layout.widths.join()) onSet(writeLayout(rest, { ...layout, widths: next }), false);
            }}
          >
            <span aria-hidden className={`h-12 w-1.5 rounded-full bg-green ${active === i ? "opacity-100" : "opacity-70"}`} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Width and order controls for a Columns block: exact widths, presets, Swap
 * columns (desktop order), and the order the columns take when stacked on a
 * phone. Used in the inspector and in the phone sheet.
 */
export function ColumnLayoutPanel({ block, onSet }: { block: Block; onSet: SetOptions }) {
  const { layout, rest, count } = layoutOf(block);
  const [error, setError] = useState("");
  if (count < 2) return <p className="text-xs text-ink-soft">Column layout needs a Columns block with two or more columns in one row.</p>;

  const presets: { label: string; widths: number[] }[] =
    count === 2
      ? [
          { label: "50/50", widths: [50, 50] },
          { label: "60/40", widths: [60, 40] },
          { label: "70/30", widths: [70, 30] },
        ]
      : [{ label: "Equal", widths: equalWidths(count) }];
  const cellsInStackOrder = stackedCells(layout.stack);
  const cellText = (index: number) => nodeSnippet({ kind: "block", id: "x", name: "x", options: [], rows: [[block.rows[0]![index]!]] }, 30);
  const apply = (next: ColumnLayout) => onSet(writeLayout(rest, next), false);

  return (
    <div className="grid gap-3">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">Column widths</p>
      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <button key={preset.label} type="button" className={buttonClass} aria-pressed={preset.widths.join() === layout.widths.join()} onClick={() => apply({ ...layout, widths: preset.widths })}>
            {preset.label}
          </button>
        ))}
        {count === 2 ? (
          <button type="button" className={buttonClass} onClick={() => apply({ ...layout, order: [layout.order[1]!, layout.order[0]!], widths: [layout.widths[1]!, layout.widths[0]!] })}>
            Swap columns
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-3">
        {layout.widths.map((width, index) => (
          <label key={index} className="grid gap-1 text-xs text-ink-soft">
            Column {index + 1} (%)
            <input
              type="number"
              inputMode="numeric"
              min={MIN_WIDTH}
              max={100 - MIN_WIDTH * (count - 1)}
              step={1}
              className="w-20 border border-rule bg-paper px-2 py-1 text-sm text-ink pointer-coarse:py-2"
              defaultValue={width}
              key={`${index}:${layout.widths.join("-")}`}
              onBlur={(event) => {
                const value = Number(event.target.value);
                if (value === width) return setError("");
                const next = setWidth(layout.widths, index, value);
                if (!next) {
                  setError(`Each column needs at least ${MIN_WIDTH}%.`);
                  event.target.value = String(width);
                  return;
                }
                setError("");
                apply({ ...layout, widths: next });
              }}
              onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()}
            />
          </label>
        ))}
      </div>
      {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">Order on a phone</p>
      <ReorderList
        rows={cellsInStackOrder.map((cell) => ({ id: String(cell), label: `Column ${cell + 1}`, snippet: cellText(cell) }))}
        selectedId={null}
        onMove={(id, index) => {
          const order = cellsInStackOrder.filter((cell) => String(cell) !== id);
          order.splice(index, 0, Number(id));
          apply({ ...layout, stack: stackFromCells(order) });
        }}
      />
    </div>
  );
}

/** The phone sheet for column layout. */
export function ColumnSheet({ block, onSet, onClose }: { block: Block; onSet: SetOptions; onClose: () => void }) {
  return (
    <>
      <div aria-hidden className="fixed inset-0 z-40 bg-black/30" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Column layout"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-auto rounded-t-lg border border-rule bg-paper p-4 pb-8 shadow-lg"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-serif text-lg text-ink">Column layout</h2>
          <button type="button" className="rounded bg-green px-4 py-2 text-sm text-paper" onClick={onClose}>
            Done
          </button>
        </div>
        <ColumnLayoutPanel block={block} onSet={onSet} />
      </div>
    </>
  );
}
