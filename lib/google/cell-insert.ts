/**
 * Writes a `Prose` node into an existing block's table cell (#431, #433).
 * Top-level `insertProse` stays in `insert.ts`; this module is the cell
 * primitive both cell-insert and reparenting share.
 */
import { parseDocument } from "@/lib/page/parse";
import type { Block, DocsDocument, DocsStructuralElement, Prose } from "@/lib/page/types";
import { markRequests } from "./commit";
import { nameRequests, nodeBounds, paragraphsOf, resolveImageUri, styleRequests } from "./insert";

export type CellDest = { blockId: string; row: number; col: number; index: number };

export type CellInsertOptions = {
  mediaBase?: string;
  imageUri?: string;
  mediaQuery?: (id: string) => string;
};

function tableOf(doc: DocsDocument, blockId: string): DocsStructuralElement {
  const { start } = nodeBounds(doc, blockId);
  const table = (doc.body?.content ?? []).find((el) => el.table && el.startIndex === start);
  if (!table) throw new Error(`Live commit could not find the table for ${blockId}`);
  return table;
}

/** Body cell content. Row 0 of the Docs table is the block label. */
export function cellContent(doc: DocsDocument, dest: Pick<CellDest, "blockId" | "row" | "col">): DocsStructuralElement[] {
  const table = tableOf(doc, dest.blockId);
  const content = table.table?.rows?.[dest.row + 1]?.tableCells?.[dest.col]?.content;
  if (!content || content.length === 0) throw new Error(`Unknown cell ${dest.blockId}[${dest.row}][${dest.col}]`);
  return content;
}

function blockOnPage(doc: DocsDocument, blockId: string): Block {
  for (const section of parseDocument(doc).sections) {
    for (const child of section.children) {
      if (child.kind === "block" && child.id === blockId) return child;
    }
  }
  throw new Error(`Missing named range for ${blockId}`);
}

/** Confirms the destination block and cell exist before a source node is removed. */
export function assertCellDest(doc: DocsDocument, dest: Pick<CellDest, "blockId" | "row" | "col">): Block {
  const block = blockOnPage(doc, dest.blockId);
  if (!block.rows[dest.row]?.[dest.col]) throw new Error(`Unknown cell ${dest.blockId}[${dest.row}][${dest.col}]`);
  cellContent(doc, dest);
  return block;
}

function cellIsEmpty(content: DocsStructuralElement[]): boolean {
  return content.every((el) => {
    if (!el.paragraph) return true;
    const text = (el.paragraph.elements ?? []).map((part) => part.textRun?.content ?? "").join("");
    const picture = (el.paragraph.elements ?? []).some((part) => part.inlineObjectElement);
    return !picture && text.replace(/\n/g, "").length === 0 && !el.paragraph.bullet;
  });
}

type Anchor = { insertAt: number; lead: string; trail: string; inherits: boolean; at: number };

function cellAnchor(content: DocsStructuralElement[], destIndex: number, children: Prose[], doc: DocsDocument): Anchor {
  const at = Math.min(Math.max(Number.isFinite(destIndex) ? Math.trunc(destIndex) : 0, 0), children.length);
  if (children.length === 0) {
    const start = content[0]?.startIndex;
    if (start == null) throw new Error("Live commit could not find a paragraph in the cell");
    return { insertAt: start, lead: "", trail: "", inherits: false, at: start };
  }
  if (at < children.length) {
    const start = nodeBounds(doc, children[at]!.id).start;
    const next = content.find((el) => el.startIndex === start);
    return { insertAt: start, lead: "", trail: "\n", inherits: !!next?.paragraph?.bullet, at: start };
  }
  const end = nodeBounds(doc, children[children.length - 1]!.id).end;
  const prev = content.find((el) => el.endIndex === end);
  return { insertAt: end - 1, lead: "\n", trail: "", inherits: !!prev?.paragraph?.bullet, at: end };
}

function fillEmptyCell(
  start: number,
  node: Prose,
  options: CellInsertOptions,
  doc: DocsDocument,
): object[] {
  const plans = paragraphsOf(node);
  const picture =
    node.tag === "img"
      ? resolveImageUri(options.mediaBase, node.image?.driveFileId ?? "", { doc, imageUri: options.imageUri, mediaQuery: options.mediaQuery })
      : null;
  const requests: object[] = [
    { insertText: { text: plans.map((plan) => plan.text).join("\n"), location: { index: start } } },
    ...styleRequests(start, plans, false),
  ];
  if (picture) {
    requests.push({ insertInlineImage: { uri: picture, location: { index: start } } });
    requests.push({ createNamedRange: { name: `pg/node/${node.id}`, range: { startIndex: start, endIndex: start + 2 } } });
    return requests;
  }
  requests.push(...nameRequests(node.id, start, plans));
  if (node.tag !== "ul" && node.tag !== "ol") requests.push(...markRequests(start, plans[0]!.text, node.marks));
  return requests;
}

/**
 * Inserts `node` into a table cell at `index` among the cell's current children.
 * Empty cells keep their mandatory trailing newline (fill in place). Occupied
 * cells insert a new paragraph the same way top-level `insertProse` does.
 */
export function insertProseIntoCellRequests(
  doc: DocsDocument,
  dest: CellDest,
  node: Prose,
  options: CellInsertOptions = {},
): object[] {
  const block = assertCellDest(doc, dest);
  const cell = block.rows[dest.row]![dest.col]!;
  const content = cellContent(doc, dest);
  if (cell.children.length === 0 || cellIsEmpty(content)) {
    const start = content[0]?.startIndex;
    if (start == null) throw new Error("Live commit could not find a paragraph in the cell");
    return fillEmptyCell(start, node, options, doc);
  }
  const picture =
    node.tag === "img"
      ? resolveImageUri(options.mediaBase, node.image?.driveFileId ?? "", { doc, imageUri: options.imageUri, mediaQuery: options.mediaQuery })
      : null;
  const plans = paragraphsOf(node);
  const anchor = cellAnchor(content, dest.index, cell.children, doc);
  const typed = anchor.trail
    ? plans.map((plan) => `${plan.text}\n`).join("")
    : anchor.lead
      ? `\n${plans.map((plan) => plan.text).join("\n")}`
      : plans.map((plan) => plan.text).join("\n");
  if (picture) {
    return [
      { insertText: { text: typed || "\n", location: { index: anchor.insertAt } } },
      ...styleRequests(anchor.at, plans, anchor.inherits),
      { insertInlineImage: { uri: picture, location: { index: anchor.at } } },
      { createNamedRange: { name: `pg/node/${node.id}`, range: { startIndex: anchor.at, endIndex: anchor.at + 2 } } },
    ];
  }
  return [
    { insertText: { text: typed, location: { index: anchor.insertAt } } },
    ...styleRequests(anchor.at, plans, anchor.inherits),
    ...nameRequests(node.id, anchor.at, plans),
    ...(node.tag === "ul" || node.tag === "ol" ? [] : markRequests(anchor.at, plans[0]!.text, node.marks)),
  ];
}
