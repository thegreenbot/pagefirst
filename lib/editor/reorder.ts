/**
 * Pure helpers for moving, duplicating and naming blocks (#228). No DOM or Node imports.
 */
import type { InsertionSlot } from "@/lib/editor/insertion-slots";
import { createId, type Block, type Node, type Prose, type Section } from "@/lib/page/types";

/** The boundary nearest a pointer height, or null when none is within `reach` pixels. */
export function nearestSlot(slots: readonly InsertionSlot[], y: number, reach = Infinity): InsertionSlot | null {
  let best: InsertionSlot | null = null;
  for (const slot of slots) {
    const distance = Math.abs(slot.y - y);
    if (distance <= reach && (!best || distance < Math.abs(best.y - y))) best = slot;
  }
  return best;
}

/**
 * Turns a boundary (an index among the section's children as they are now) into
 * the arguments of `moveNode`, whose index counts after the node is taken out.
 * Null when the move would leave the node where it is.
 */
export function moveTarget(
  sections: readonly Section[],
  nodeId: string,
  slot: { sectionId: string; index: number },
): { toSectionId: string; index: number } | null {
  for (const section of sections) {
    const from = section.children.findIndex((child) => child.id === nodeId);
    if (from === -1) continue;
    if (section.id !== slot.sectionId) return { toSectionId: slot.sectionId, index: slot.index };
    const index = slot.index > from ? slot.index - 1 : slot.index;
    return index === from ? null : { toSectionId: slot.sectionId, index };
  }
  return null;
}

const PROSE_LABEL: Record<Prose["tag"], string> = {
  h1: "Heading",
  h2: "Heading",
  h3: "Heading",
  h4: "Heading",
  p: "Text",
  ul: "List",
  ol: "List",
  img: "Image",
};

/** A short name for a block or paragraph, for menus and the reorder sheet. */
export function nodeLabel(node: Node): string {
  if (node.kind === "block") return node.name === "data-table" ? "Data table" : node.name.charAt(0).toUpperCase() + node.name.slice(1);
  return PROSE_LABEL[node.tag];
}

/** The first words of a node's text, for telling rows apart. */
export function nodeSnippet(node: Node, max = 40): string {
  const text =
    node.kind === "block"
      ? (node.rows.flat().flatMap((cell) => cell.children).find((child) => child.text)?.text ?? "")
      : node.tag === "img"
        ? (node.image?.alt ?? "")
        : (node.items?.[0] ?? node.text ?? "");
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function cloneProse(node: Prose): Prose {
  return { ...structuredClone(node), id: createId("p") };
}

/** A copy of a block or paragraph with fresh ids throughout. */
export function duplicateNode(node: Node): Node {
  if (node.kind === "prose") return cloneProse(node);
  const block: Block = {
    ...structuredClone(node),
    id: createId("block"),
    rows: node.rows.map((row) => row.map((cell) => ({ id: createId("cell"), children: cell.children.map(cloneProse) }))),
  };
  return block;
}
