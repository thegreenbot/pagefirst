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
  /** The index passed to insertProse / insertBlock. */
  index: number;
  /** Vertical position of the boundary. */
  y: number;
  left: number;
  right: number;
  /** For a screen reader: where this boundary is. */
  label: string;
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
