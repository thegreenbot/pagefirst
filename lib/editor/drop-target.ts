/**
 * 2D drop hit-testing for the editor overlay (#433). Sibling reorder keeps the
 * existing 1D insertion slots; dropping `Prose` into a container cell uses the
 * interior of the cell, with top/bottom edge bands reserved for sibling slots
 * so row rearrangement does not regress.
 */
import { cellCoord, cellDropLabel, locateNode } from "@/lib/page/cell";
import type { Page, Node } from "@/lib/page/types";
import type { Box, InsertionSlot, NodeRect } from "@/lib/editor/insertion-slots";
import { nearestSlot } from "@/lib/editor/reorder";

/** Top and bottom bands of a container that still mean "reorder beside this block". */
export const EDGE_BAND = 14;

export type DropTarget =
  | { kind: "sibling"; slot: InsertionSlot }
  | { kind: "cell"; blockId: string; row: number; col: number; index: number; box: Box; label: string }
  | { kind: "blocked"; box: Box; label: string };

function contains(box: Box, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

function inEdgeBand(box: Box, y: number, band = EDGE_BAND): boolean {
  return y - box.top <= band || box.bottom - y <= band;
}

function cellInsertIndex(cell: Box, children: { id: string }[], rects: Map<string, NodeRect>, y: number): number {
  if (children.length === 0) return 0;
  for (let i = 0; i < children.length; i += 1) {
    const rect = rects.get(children[i]!.id);
    if (!rect) continue;
    const mid = (rect.top + rect.bottom) / 2;
    if (y < mid) return i;
  }
  return children.length;
}

function siblingDrop(slots: readonly InsertionSlot[], y: number, canDrop: (slot: InsertionSlot) => boolean): DropTarget | null {
  const slot = nearestSlot(
    slots.filter((item) => !item.cell && canDrop(item)),
    y,
  );
  return slot ? { kind: "sibling", slot } : null;
}

/**
 * Resolves a pointer position to a sibling slot, a cell drop, or a blocked nest.
 * `canDropSibling` is the existing reorder predicate.
 */
export function resolveDropTarget(args: {
  page: Page;
  node: Node;
  x: number;
  y: number;
  rects: readonly NodeRect[];
  slots: readonly InsertionSlot[];
  canDropSibling: (slot: InsertionSlot) => boolean;
}): DropTarget | null {
  const byId = new Map(args.rects.map((rect) => [rect.id, rect]));
  const prose = args.node.kind === "prose";

  for (const section of args.page.sections) {
    for (const child of section.children) {
      if (child.kind !== "block") continue;
      const rect = byId.get(child.id);
      if (!rect?.cells || rect.cells.length === 0) continue;
      if (!contains(rect, args.x, args.y)) continue;
      const band = Math.min(EDGE_BAND, Math.max(8, (rect.bottom - rect.top) / 5));
      if (inEdgeBand(rect, args.y, band)) return siblingDrop(args.slots, args.y, args.canDropSibling);

      const flat = child.rows.flat();
      let hit = -1;
      for (let i = 0; i < rect.cells.length && i < flat.length; i += 1) {
        if (contains(rect.cells[i]!, args.x, args.y)) {
          hit = i;
          break;
        }
      }
      if (hit === -1) return siblingDrop(args.slots, args.y, args.canDropSibling);

      const box = rect.cells[hit]!;
      if (!prose) return { kind: "blocked", box, label: "Cannot nest blocks" };

      const coord = cellCoord(child, hit);
      if (!coord) return siblingDrop(args.slots, args.y, args.canDropSibling);
      const cell = flat[hit]!;
      let index = cellInsertIndex(box, cell.children, byId, args.y);
      try {
        const place = locateNode(args.page, args.node.id);
        if (place.kind === "cell" && place.block.id === child.id && place.row === coord.row && place.col === coord.col) {
          if (index > place.index) index -= 1;
        }
      } catch {
        return null;
      }
      return {
        kind: "cell",
        blockId: child.id,
        row: coord.row,
        col: coord.col,
        index,
        box,
        label: cellDropLabel(child, hit),
      };
    }
  }
  return siblingDrop(args.slots, args.y, args.canDropSibling);
}

/** Turns a sibling insertion slot into a `moveNode` after the dragged node is taken out. */
export function siblingMoveIndex(
  page: Page,
  nodeId: string,
  slot: { sectionId: string; index: number },
): { toSectionId: string; index: number } | null {
  try {
    const place = locateNode(page, nodeId);
    if (place.kind === "cell") return { toSectionId: slot.sectionId, index: slot.index };
    if (place.section.id !== slot.sectionId) return { toSectionId: slot.sectionId, index: slot.index };
    const index = slot.index > place.index ? slot.index - 1 : slot.index;
    return index === place.index ? null : { toSectionId: slot.sectionId, index };
  } catch {
    return null;
  }
}
