/**
 * Where the editor offers contextual insertion (#226). The preview frame
 * reports the box of every `data-pf-id` element; this turns those boxes and the
 * draft's structure into the boundaries between blocks, including the first and
 * last position of a section and an empty section.
 *
 * Pure and free of Node and DOM imports: the editor runs it in the browser.
 */
import type { Section } from "@/lib/page/types";

/** A box in the preview frame's coordinates (CSS pixels). */
export type Box = { top: number; bottom: number; left: number; right: number };

/** `cells` are the direct cell boxes of a block (#229), in source order. */
export type NodeRect = Box & { id: string; cells?: Box[] };

export type InsertionSlot = {
  /** Stable across renders, for React keys and focus return. */
  key: string;
  sectionId: string;
  /** The index passed to insertProse / insertBlock / insertCellProse. */
  index: number;
  /** Vertical position of the boundary. */
  y: number;
  left: number;
  right: number;
  /** For a screen reader: where this boundary is. */
  label: string;
  /** When set, insert into this Columns cell instead of the section. `primary` marks the end/empty slot shown without hover. */
  cell?: { blockId: string; row: number; col: number; primary?: boolean };
};

function describe(position: number, count: number, sectionNumber: number): string {
  if (count === 0) return `Add to empty section ${sectionNumber}`;
  if (position === 0) return `Add at the start of section ${sectionNumber}`;
  if (position === count) return `Add at the end of section ${sectionNumber}`;
  return `Add between blocks ${position} and ${position + 1} of section ${sectionNumber}`;
}

export function insertionSlots(sections: Section[], rects: NodeRect[]): InsertionSlot[] {
  const byId = new Map(rects.map((rect) => [rect.id, rect]));
  const slots: InsertionSlot[] = [];
  sections.forEach((section, sectionIndex) => {
    const box = byId.get(section.id);
    const children = section.children.map((child) => byId.get(child.id));
    const count = children.length;
    for (let index = 0; index <= count; index += 1) {
      const before = children[index - 1];
      const after = children[index];
      let y: number | null = null;
      if (count === 0) y = box ? box.top : null;
      else if (index === 0) y = after ? after.top : null;
      else if (index === count) y = before ? before.bottom : null;
      else if (before && after) y = (before.bottom + after.top) / 2;
      if (y === null) continue;
      const frame = box ?? before ?? after;
      if (!frame) continue;
      slots.push({
        key: `${section.id}:${index}`,
        sectionId: section.id,
        index,
        y,
        left: frame.left,
        right: frame.right,
        label: describe(index, count, sectionIndex + 1),
      });
    }
  });
  return slots;
}

function cellLabel(position: number, count: number, col: number, columnCount: number): string {
  const column = `column ${col + 1} of ${columnCount}`;
  if (count === 0) return `Add to empty ${column} of Columns block`;
  if (position === 0) return `Add at the start of ${column} of Columns block`;
  if (position === count) return `Add at the end of ${column} of Columns block`;
  return `Add between items ${position} and ${position + 1} of ${column} of Columns block`;
}

/**
 * Insertion points inside each Columns cell. Shown when that block is selected
 * so authors can add Text, Image and other Prose without leaving the cell.
 */
export function cellInsertionSlots(sections: Section[], rects: NodeRect[], blockId: string | null): InsertionSlot[] {
  if (!blockId) return [];
  const byId = new Map(rects.map((rect) => [rect.id, rect]));
  const slots: InsertionSlot[] = [];
  for (const section of sections) {
    const block = section.children.find((child) => child.kind === "block" && child.id === blockId);
    if (!block || block.kind !== "block" || block.name !== "columns") continue;
    const blockRect = byId.get(block.id);
    const cells = blockRect?.cells;
    if (!cells) continue;
    let cellIndex = 0;
    block.rows.forEach((row, rowIndex) => {
      row.forEach((cell, col) => {
        const frame = cells[cellIndex];
        cellIndex += 1;
        if (!frame) return;
        const children = cell.children.map((child) => byId.get(child.id));
        const count = children.length;
        for (let index = 0; index <= count; index += 1) {
          const before = children[index - 1];
          const after = children[index];
          let y: number | null = null;
          if (count === 0) y = (frame.top + frame.bottom) / 2;
          else if (index === 0) y = after ? after.top : frame.top;
          else if (index === count) y = before ? before.bottom : frame.bottom;
          else if (before && after) y = (before.bottom + after.top) / 2;
          if (y === null) continue;
          slots.push({
            key: `${block.id}:${rowIndex}:${col}:${index}`,
            sectionId: section.id,
            index,
            y,
            left: frame.left,
            right: frame.right,
            label: cellLabel(index, count, col, row.length),
            cell: { blockId: block.id, row: rowIndex, col, primary: index === count },
          });
        }
      });
    });
  }
  return slots;
}
