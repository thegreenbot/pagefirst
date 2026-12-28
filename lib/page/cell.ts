/**
 * Cell-targeted page helpers (#431, #433). Insert and lookup stay here so a
 * later cell-insert op can reuse the same bounds checks without touching
 * section-level `insertProse`.
 */
import type { Block, Cell, Node, Page, Prose, Section } from "./types";

export type NodePlace =
  | { kind: "section"; section: Section; index: number; node: Node }
  | { kind: "cell"; section: Section; block: Block; row: number; col: number; index: number; node: Prose };

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return 0;
  const whole = Math.trunc(index);
  if (whole < 0) return 0;
  if (whole > length) return length;
  return whole;
}

/** Where a node sits: a section child, or a paragraph inside a block cell. */
export function locateNode(page: Page, id: string): NodePlace {
  for (const section of page.sections) {
    const index = section.children.findIndex((child) => child.id === id);
    if (index !== -1) return { kind: "section", section, index, node: section.children[index]! };
    for (const child of section.children) {
      if (child.kind !== "block") continue;
      for (let row = 0; row < child.rows.length; row += 1) {
        const cells = child.rows[row]!;
        for (let col = 0; col < cells.length; col += 1) {
          const proseIndex = cells[col]!.children.findIndex((prose) => prose.id === id);
          if (proseIndex !== -1) {
            return { kind: "cell", section, block: child, row, col, index: proseIndex, node: cells[col]!.children[proseIndex]! };
          }
        }
      }
    }
  }
  throw new Error(`Unknown node ${id}`);
}

export function blockById(page: Page, id: string): Block {
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.kind === "block" && child.id === id) return child;
    }
  }
  throw new Error(`Unknown node ${id}`);
}

/** The cell at `row`,`col` of a top-level block. */
export function cellAt(page: Page, blockId: string, row: number, col: number): Cell {
  const block = blockById(page, blockId);
  const cell = block.rows[row]?.[col];
  if (!cell) throw new Error(`Unknown cell ${blockId}[${row}][${col}]`);
  return cell;
}

/**
 * Inserts `node` into a block cell. Used by reparenting now and by cell-level
 * insert (#431) later. `index` is clamped to the cell's current children.
 */
export function insertProseIntoCell(page: Page, blockId: string, row: number, col: number, index: number, node: Prose): void {
  const cell = cellAt(page, blockId, row, col);
  cell.children.splice(clampIndex(index, cell.children.length), 0, structuredClone(node));
}

/** Takes a node out of its section or cell and returns it. */
export function takeNode(page: Page, id: string): Node {
  const place = locateNode(page, id);
  if (place.kind === "section") {
    const [node] = place.section.children.splice(place.index, 1);
    return node!;
  }
  const [node] = place.block.rows[place.row]![place.col]!.children.splice(place.index, 1);
  return node!;
}

/**
 * Whether `nodeId` may land in the given cell. Blocks cannot nest; a block
 * cannot be dropped into itself; the cell must exist.
 */
export function canMoveIntoCell(page: Page, nodeId: string, blockId: string, row: number, col: number): boolean {
  try {
    const place = locateNode(page, nodeId);
    if (place.node.kind !== "prose") return false;
    if (place.node.id === blockId) return false;
    cellAt(page, blockId, row, col);
    return true;
  } catch {
    return false;
  }
}

/** Flat cell index in source order, matching preview `NodeRect.cells`. */
export function cellCoord(block: Block, flatIndex: number): { row: number; col: number } | null {
  let i = 0;
  for (let row = 0; row < block.rows.length; row += 1) {
    const cells = block.rows[row]!;
    for (let col = 0; col < cells.length; col += 1) {
      if (i === flatIndex) return { row, col };
      i += 1;
    }
  }
  return null;
}

export function cellDropLabel(block: Block, flatIndex: number): string {
  const name = block.name.charAt(0).toUpperCase() + block.name.slice(1);
  if (block.name === "hero") {
    const coord = cellCoord(block, flatIndex);
    if (coord && block.rows.length > 1) return `Drop into Hero ${coord.row + 1}`;
    return "Drop into Hero";
  }
  if (block.name === "cards") return `Drop into Card ${flatIndex + 1}`;
  if (block.name === "columns") return `Drop into Column ${flatIndex + 1}`;
  return `Drop into ${name} ${flatIndex + 1}`;
}
