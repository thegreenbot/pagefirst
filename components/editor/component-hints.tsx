"use client";

import type { ComponentHierarchy } from "@/lib/editor/component-select";
import { hintPillPosition, organismGlyph, pillsCollide } from "@/lib/editor/component-select";
import type { NodeRect } from "@/lib/editor/insertion-slots";

/**
 * Hover hints and selection hierarchy pills over the preview canvas.
 *
 * - Hovering any component reveals what clicking will select. When hovering an
 *   atomic component inside a wrapping organism (Columns, Cards, Hero), the
 *   hover hint offers both the wrapping organism and the single atom so the
 *   author can preview either outline on hover and click to select either.
 * - Selecting an inner atomic component shows a quiet breadcrumb pill above it
 *   (`[ Organism › Atom ]`) so desktop and touch authors alike can switch
 *   selection to the wrapping organism with one click or tap.
 */
export function ComponentHints({
  selected,
  selectedRect,
  selectedIsImage = false,
  coarsePointer = false,
  hideSelectedBar = false,
  hovered,
  hoveredRect,
  previewHoverId,
  onSelect,
  onPreviewHover,
}: {
  selected: ComponentHierarchy | null;
  selectedRect: NodeRect | null;
  /** Images put their own toolbar above the rect, so keep the selection pill below them. */
  selectedIsImage?: boolean;
  /** Touch devices render taller pills so they stay easy to tap without touching the border. */
  coarsePointer?: boolean;
  /** Hide the selected pill while the desktop floating FormatToolbar occupies the same space. */
  hideSelectedBar?: boolean;
  hovered: ComponentHierarchy | null;
  hoveredRect: NodeRect | null;
  /** Which pill segment is currently hovered (previews that outline in the iframe). */
  previewHoverId: string | null;
  onSelect: (id: string) => void;
  onPreviewHover: (id: string | null) => void;
}) {
  const pillHeight = coarsePointer ? 38 : 28;
  const showSelected = Boolean(selected && selectedRect && !hideSelectedBar);
  const selectedPos = showSelected && selectedRect
    ? hintPillPosition(selectedRect, { height: pillHeight, gap: 6, preferBelow: selectedIsImage })
    : null;

  const showHover = Boolean(
    hovered &&
      hoveredRect &&
      hovered.target.id !== selected?.target.id,
  );

  let hoverPos = showHover && hoveredRect
    ? hintPillPosition(hoveredRect, { height: pillHeight, gap: 6 })
    : null;

  if (hoverPos && selectedPos && hoveredRect && pillsCollide(hoverPos, selectedPos)) {
    // Shift beside the selected organism badge on the top edge so the hint does not cover sibling text below.
    hoverPos = {
      top: selectedPos.top,
      left: Math.max(selectedPos.left + 116, hoverPos.left),
      placement: selectedPos.placement,
    };
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      {showSelected && selected && selectedPos ? (
        <div
          style={{ top: selectedPos.top, left: selectedPos.left }}
          className="pointer-events-none absolute max-w-[calc(100%-0.5rem)]"
        >
          {selected.organism ? (
            <div
              role="group"
              aria-label="Selected component hierarchy"
              data-testid="selection-hint"
              className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-green/40 bg-paper/95 p-0.5 text-xs shadow-sm"
            >
              <button
                type="button"
                aria-label={`Select ${selected.organism.label}`}
                title={`Select wrapping ${selected.organism.label}`}
                onMouseEnter={() => onPreviewHover(selected.organism!.id)}
                onMouseLeave={() => onPreviewHover(null)}
                onClick={() => {
                  onPreviewHover(null);
                  onSelect(selected.organism!.id);
                }}
                className={`inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-green pointer-coarse:min-h-8 pointer-coarse:px-2.5 ${
                  previewHoverId === selected.organism.id
                    ? "bg-green/15 text-green"
                    : "text-ink-soft hover:bg-green/15 hover:text-green"
                }`}
              >
                <span aria-hidden className="text-[11px] leading-none">
                  {organismGlyph(selected.organism.blockName)}
                </span>
                <span>{selected.organism.label}</span>
              </button>
              <span aria-hidden className="select-none px-0.5 text-ink-soft/70">
                ›
              </span>
              <span
                aria-current="true"
                className="inline-flex min-h-6 items-center rounded-full bg-green px-2 py-0.5 font-medium text-paper pointer-coarse:min-h-8 pointer-coarse:px-2.5"
              >
                {selected.target.label}
              </span>
            </div>
          ) : (
            <div
              data-testid="selection-hint"
              className="inline-flex min-h-6 items-center gap-1 rounded-full bg-green px-2.5 py-0.5 text-xs font-medium text-paper shadow-sm"
            >
              {selected.target.role === "organism" ? (
                <span aria-hidden className="text-[11px] leading-none">
                  {organismGlyph(selected.target.blockName)}
                </span>
              ) : null}
              <span>{selected.target.label}</span>
            </div>
          )}
        </div>
      ) : null}

      {showHover && hovered && hoverPos ? (
        <div
          style={{ top: hoverPos.top, left: hoverPos.left }}
          className={`pointer-events-auto absolute max-w-[calc(100%-0.5rem)] ${
            hoverPos.placement === "above" ? "pb-2" : "pt-2"
          }`}
          onMouseLeave={() => onPreviewHover(null)}
        >
          <div
            role="group"
            aria-label="Hover component selector"
            data-testid="hover-hint"
            className="inline-flex items-center gap-0.5 rounded-full border border-green/45 bg-paper/95 p-0.5 text-xs shadow-sm"
          >
            {hovered.organism && hovered.organism.id !== selected?.target.id ? (
              <>
                <button
                  type="button"
                  aria-label={`Select ${hovered.organism.label}`}
                  title={`Select wrapping ${hovered.organism.label}`}
                  onMouseEnter={() => onPreviewHover(hovered.organism!.id)}
                  onMouseLeave={() => onPreviewHover(null)}
                  onClick={() => {
                    onPreviewHover(null);
                    onSelect(hovered.organism!.id);
                  }}
                  className={`inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-green ${
                    previewHoverId === hovered.organism.id
                      ? "bg-green text-paper font-medium"
                      : "text-ink-soft hover:bg-green/15 hover:text-green"
                  }`}
                >
                  <span aria-hidden className="text-[11px] leading-none">
                    {organismGlyph(hovered.organism.blockName)}
                  </span>
                  <span>{hovered.organism.label}</span>
                </button>
                <span aria-hidden className="select-none px-0.5 text-ink-soft/70">
                  ›
                </span>
              </>
            ) : null}
            <button
              type="button"
              aria-label={`Select ${hovered.target.label}`}
              title={`Select ${hovered.target.label}`}
              onMouseEnter={() => onPreviewHover(hovered.target.id)}
              onMouseLeave={() => onPreviewHover(null)}
              onClick={() => {
                onPreviewHover(null);
                onSelect(hovered.target.id);
              }}
              className={`inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-green ${
                previewHoverId === hovered.organism?.id
                  ? "text-ink-soft hover:bg-green/15 hover:text-green"
                  : "bg-green/12 text-green hover:bg-green hover:text-paper"
              }`}
            >
              {hovered.target.role === "organism" ? (
                <span aria-hidden className="text-[11px] leading-none">
                  {organismGlyph(hovered.target.blockName)}
                </span>
              ) : null}
              <span>{hovered.target.label}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
