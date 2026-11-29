import { parseDocument } from "@/lib/page/parse";
import type { Block, DocsDocument, DocsStructuralElement, Node, ProseTag } from "@/lib/page/types";
import { nodeBounds, sectionBreakBounds } from "./insert";

/**
 * Live commit of edits to nodes already in the Doc: removeNode, setTag and
 * setBlockOptions. Each builder reads the Doc as Google last returned it and
 * returns Docs requests for that one op; the caller refetches between ops.
 */

export type Found = { node: Node; inBlock?: Block };

/** A top-level node or a paragraph inside a block's cell, by id. */
export function findNode(doc: DocsDocument, id: string): Found {
  const page = parseDocument(doc);
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.id === id) return { node: child };
      if (child.kind !== "block") continue;
      for (const row of child.rows) {
        for (const cell of row) {
          const prose = cell.children.find((item) => item.id === id);
          if (prose) return { node: prose, inBlock: child };
        }
      }
    }
  }
  throw new Error(`Missing named range for ${id}`);
}

/** The section and position of a top-level node. */
export function locateTopLevel(doc: DocsDocument, id: string): { sectionId: string; index: number } {
  for (const section of parseDocument(doc).sections) {
    const index = section.children.findIndex((child) => child.id === id);
    if (index !== -1) return { sectionId: section.id, index };
  }
  throw new Error(`Missing named range for ${id}`);
}

function tableAt(doc: DocsDocument, index: number): DocsStructuralElement | undefined {
  return (doc.body?.content ?? []).find((el) => el.table && el.startIndex === index);
}

/** The table cell content a range sits in, when it is not at the top level. */
function cellContaining(doc: DocsDocument, start: number, end: number): DocsStructuralElement[] | null {
  for (const el of doc.body?.content ?? []) {
    if (!el.table || el.startIndex == null || el.endIndex == null) continue;
    if (start <= el.startIndex || end > el.endIndex) continue;
    for (const row of el.table.rows ?? []) {
      for (const cell of row.tableCells ?? []) {
        const content = cell.content ?? [];
        const first = content[0]?.startIndex;
        const last = content[content.length - 1]?.endIndex;
        if (first != null && last != null && start >= first && end <= last) return content;
      }
    }
  }
  return null;
}

/** A section goes from its `---` break to the next break, or to the end of the Doc. */
function removeSectionRequests(doc: DocsDocument, sectionId: string): object[] {
  const sections = parseDocument(doc).sections;
  const at = sections.findIndex((section) => section.id === sectionId);
  if (at === 0) throw new Error("Live commit cannot remove the first section");
  const start = sectionBreakBounds(doc, sectionId).start;
  const els = doc.body?.content ?? [];
  const endIndex =
    at < sections.length - 1
      ? sectionBreakBounds(doc, sections[at + 1].id).start
      : (els[els.length - 1]?.endIndex ?? start + 1) - 1; // the body's last newline stays
  if (endIndex <= start) return [];
  return [{ deleteContentRange: { range: { startIndex: start, endIndex } } }];
}

export function removeRequests(doc: DocsDocument, nodeId: string): object[] {
  if (parseDocument(doc).sections.some((section) => section.id === nodeId)) return removeSectionRequests(doc, nodeId);
  findNode(doc, nodeId);
  const { start, end } = nodeBounds(doc, nodeId);
  const els = doc.body?.content ?? [];
  const cell = cellContaining(doc, start, end);
  // The last newline of the body or of a cell cannot be deleted: empty that paragraph instead.
  const container = cell ?? els;
  const lastEnd = container[container.length - 1]?.endIndex;
  const keepNewline = lastEnd === end && !tableAt(doc, start);
  const endIndex = keepNewline ? end - 1 : end;
  if (endIndex <= start) return [];
  return [{ deleteContentRange: { range: { startIndex: start, endIndex } } }];
}

const STYLE: Record<string, string> = { h1: "HEADING_1", h2: "HEADING_2", h3: "HEADING_3", h4: "HEADING_4", p: "NORMAL_TEXT" };

export function setTagRequests(doc: DocsDocument, nodeId: string, tag: ProseTag): object[] {
  const found = findNode(doc, nodeId);
  const prose = found.node.kind === "prose" ? found.node : null;
  if (!prose) throw new Error(`Live commit cannot set a tag on ${nodeId}: it is not a paragraph`);
  if (prose.tag === "img" || tag === "img") throw new Error("Live commit does not support setTag on images");
  const { start, end } = nodeBounds(doc, nodeId);
  const range = { startIndex: start, endIndex: end };
  const wasList = prose.tag === "ul" || prose.tag === "ol";
  if (tag === "ul" || tag === "ol") {
    return [
      { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } },
      {
        createParagraphBullets: {
          range,
          bulletPreset: tag === "ol" ? "NUMBERED_DECIMAL_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE",
        },
      },
    ];
  }
  return [
    ...(wasList ? [{ deleteParagraphBullets: { range } }] : []),
    { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: STYLE[tag] ?? "NORMAL_TEXT" }, fields: "namedStyleType" } },
  ];
}

export function setBlockOptionsRequests(doc: DocsDocument, nodeId: string, options: string[]): object[] {
  const found = findNode(doc, nodeId);
  if (found.node.kind !== "block") throw new Error(`Live commit cannot set options on ${nodeId}: it is not a block`);
  const { start } = nodeBounds(doc, nodeId);
  const table = tableAt(doc, start);
  const content = table?.table?.rows?.[0]?.tableCells?.[0]?.content ?? [];
  const first = content[0]?.startIndex;
  const last = content[content.length - 1]?.endIndex;
  if (first == null || last == null) throw new Error("Live commit could not find the block's label cell");
  const name = found.node.name;
  const label = (options.length > 0 ? `${name} (${options.join(", ")})` : name).replace(/[\r\n]+/g, " ");
  const requests: object[] = [];
  if (last - 1 > first) requests.push({ deleteContentRange: { range: { startIndex: first, endIndex: last - 1 } } });
  requests.push({ insertText: { text: label, location: { index: first } } });
  return requests;
}
