import { FIRST_SECTION_ID, parseDocument } from "@/lib/page/parse";
import { createId } from "@/lib/page/types";
import type { Block, DocsDocument, DocsStructuralElement, Op, Prose } from "@/lib/page/types";
import { markRequests } from "./commit";

/**
 * Live commit of inserted nodes (insertProse, insertCellProse, insertBlock). Pure: each builder
 * takes the Doc as Google last returned it and returns Docs requests.
 *
 * Insertion works from the Doc's top-level paragraphs. New paragraphs go in front
 * of the paragraph that follows the insertion point; when a table follows, they
 * go at the end of the paragraph before it. A block is a table, so it is built in
 * two steps with a refetch between them: insertBlockTable, then fillBlockTable
 * once the real cell indexes are known.
 */

type Span = { start: number; end: number };

export type ParagraphPlan = {
  text: string;
  style: string;
  list?: "ul" | "ol";
};

const HEADING: Record<string, string> = { h1: "HEADING_1", h2: "HEADING_2", h3: "HEADING_3", h4: "HEADING_4" };

export function oneLine(text: string | undefined): string {
  return (text ?? "").replace(/[\r\n]+/g, " ");
}

export function paragraphsOf(node: Prose): ParagraphPlan[] {
  if (node.tag === "img") return [{ text: "", style: "NORMAL_TEXT" }]; // the picture itself is added after the paragraph
  if (node.tag === "ul" || node.tag === "ol") {
    const items = node.items && node.items.length > 0 ? node.items : [""];
    return items.map((item) => ({ text: oneLine(item), style: "NORMAL_TEXT", list: node.tag as "ul" | "ol" }));
  }
  return [{ text: oneLine(node.text), style: HEADING[node.tag] ?? "NORMAL_TEXT" }];
}

/** Every range a node's named range covers, as one span. */
export function nodeBounds(doc: DocsDocument, nodeId: string): Span {
  const wanted = `pg/node/${nodeId}`;
  let start = Infinity;
  let end = -Infinity;
  for (const [key, group] of Object.entries(doc.namedRanges ?? {})) {
    if (key !== wanted && group?.name !== wanted) continue;
    for (const named of group?.namedRanges ?? []) {
      for (const range of named.ranges ?? []) {
        if (range.startIndex == null || range.endIndex == null || range.endIndex <= range.startIndex) continue;
        start = Math.min(start, range.startIndex);
        end = Math.max(end, range.endIndex);
      }
    }
  }
  if (start === Infinity) throw new Error(`Missing named range for ${nodeId}`);
  return { start, end };
}

export function sectionBreakBounds(doc: DocsDocument, sectionId: string): Span {
  const wanted = `pg/section/${sectionId}`;
  for (const [key, group] of Object.entries(doc.namedRanges ?? {})) {
    if (key !== wanted && group?.name !== wanted) continue;
    for (const named of group?.namedRanges ?? []) {
      const range = named.ranges?.[0];
      if (range?.startIndex != null && range.endIndex != null) {
        return { start: range.startIndex, end: range.endIndex };
      }
    }
  }
  throw new Error(`Missing named range for ${sectionId}`);
}

function tableLabel(el: DocsStructuralElement): string {
  let text = "";
  for (const part of el.table?.rows?.[0]?.tableCells?.[0]?.content ?? []) {
    for (const run of part.paragraph?.elements ?? []) text += run.textRun?.content ?? "";
  }
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Where a section with no children starts: after its break and any metadata tables. */
function emptySectionStart(doc: DocsDocument, sectionId: string): number {
  const els = doc.body?.content ?? [];
  let i = 0;
  if (sectionId !== FIRST_SECTION_ID) {
    const brk = sectionBreakBounds(doc, sectionId);
    i = els.findIndex((el) => el.startIndex === brk.start);
    if (i === -1) throw new Error(`Missing named range for ${sectionId}`);
    i += 1;
  }
  while (i < els.length) {
    const el = els[i];
    const label = el.table ? tableLabel(el) : "";
    if (!el.paragraph && !el.table) {
      i += 1; // the body's opening section break
      continue;
    }
    if (el.table && (label === "metadata" || label === "section metadata")) {
      i += 1;
      continue;
    }
    break;
  }
  if (i < els.length) return els[i].startIndex ?? 1;
  const last = els[els.length - 1];
  return last?.endIndex ?? 1;
}

/** The Doc index a node inserted at `index` of a section goes in front of. */
export function insertionIndex(doc: DocsDocument, sectionId: string, index: number): number {
  const page = parseDocument(doc);
  const section = page.sections.find((item) => item.id === sectionId);
  if (!section) throw new Error(`Missing named range for ${sectionId}`);
  const children = section.children;
  const at = Math.min(Math.max(Number.isFinite(index) ? Math.trunc(index) : 0, 0), children.length);
  if (at < children.length) return nodeBounds(doc, children[at].id).start;
  if (children.length > 0) return nodeBounds(doc, children[children.length - 1].id).end;
  return emptySectionStart(doc, sectionId);
}

type Anchor = { insertAt: number; lead: string; trail: string; inherits: boolean };

/** Where text for new top-level paragraphs is typed so they start at `at`. */
function anchorFor(doc: DocsDocument, at: number): Anchor {
  const els = doc.body?.content ?? [];
  const next = els.find((el) => el.startIndex === at && el.paragraph);
  if (next) return { insertAt: at, lead: "", trail: "\n", inherits: !!next.paragraph?.bullet };
  const prev = els.find((el) => el.endIndex === at && el.paragraph);
  if (prev) return { insertAt: at - 1, lead: "\n", trail: "", inherits: !!prev.paragraph?.bullet };
  throw new Error(`Live commit cannot find a paragraph to insert at ${at}`);
}

/** Style requests for paragraphs laid out one after another from `start`. */
export function styleRequests(start: number, plans: ParagraphPlan[], inheritedBullet: boolean): object[] {
  const requests: object[] = [];
  const bullets: object[] = [];
  let pos = start;
  let run: { list: "ul" | "ol"; startIndex: number } | null = null;
  const closeRun = (endIndex: number) => {
    if (!run) return;
    bullets.push({
      createParagraphBullets: {
        range: { startIndex: run.startIndex, endIndex },
        bulletPreset: run.list === "ol" ? "NUMBERED_DECIMAL_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE",
      },
    });
    run = null;
  };
  for (const plan of plans) {
    const range = { startIndex: pos, endIndex: pos + plan.text.length + 1 };
    requests.push({
      updateParagraphStyle: { range, paragraphStyle: { namedStyleType: plan.style }, fields: "namedStyleType" },
    });
    if (run && run.list !== plan.list) closeRun(pos);
    if (plan.list && !run) run = { list: plan.list, startIndex: pos };
    if (!plan.list && inheritedBullet) bullets.push({ deleteParagraphBullets: { range } });
    pos = range.endIndex;
  }
  closeRun(pos);
  return [...requests, ...bullets];
}

/** One named range per paragraph, so a list keeps every item addressable. */
export function nameRequests(nodeId: string, start: number, plans: ParagraphPlan[]): object[] {
  const requests: object[] = [];
  let pos = start;
  for (const plan of plans) {
    const end = pos + plan.text.length + 1;
    requests.push({ createNamedRange: { name: `pg/node/${nodeId}`, range: { startIndex: pos, endIndex: end } } });
    pos = end;
  }
  return requests;
}

/**
 * Media ids of uploaded images. Docs fetches them from the app (`/api/media/...`),
 * so insert never needs a temporary Drive "anyone with the link" share (#20).
 * Real Drive file ids are refused here; see `withTempPublicShare` if a path must
 * still share a Drive file briefly.
 */
const MEDIA_ID = /^m_[a-z0-9]{8}$/;

export function imageUri(mediaBase: string | undefined, driveFileId: string, mediaQuery?: (id: string) => string): string {
  if (!mediaBase) throw new Error("Live commit cannot insert images: APP_URL is not set, so Google cannot fetch them");
  if (!MEDIA_ID.test(driveFileId)) throw new Error("Live commit can only insert images uploaded in Pagefirst");
  return `${mediaBase.replace(/\/+$/, "")}/api/media/${driveFileId}${mediaQuery ? mediaQuery(driveFileId) : ""}`;
}

/** Short-lived content URI for a picture already in the Doc, when the Docs response includes it. */
export function contentUriOf(doc: DocsDocument | undefined, objectId: string): string | undefined {
  const uri = doc?.inlineObjects?.[objectId]?.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri;
  return uri ? uri : undefined;
}

/**
 * URI for `insertInlineImage`: an uploaded `m_*` media URL, a caller-supplied URI
 * (captured before a move deletes the old object), or the Doc's current `contentUri`.
 */
export function resolveImageUri(
  mediaBase: string | undefined,
  driveFileId: string,
  options: { doc?: DocsDocument; imageUri?: string; mediaQuery?: (id: string) => string } = {},
): string {
  if (options.imageUri) return options.imageUri;
  if (MEDIA_ID.test(driveFileId)) return imageUri(mediaBase, driveFileId, options.mediaQuery);
  const fromDoc = contentUriOf(options.doc, driveFileId);
  if (fromDoc) return fromDoc;
  if (!mediaBase) throw new Error("Live commit cannot insert images: APP_URL is not set, so Google cannot fetch them");
  throw new Error("Live commit can only insert images uploaded in Pagefirst");
}

export function insertProseRequests(
  doc: DocsDocument,
  op: Extract<Op, { op: "insertProse" }>,
  options: { mediaBase?: string; imageUri?: string; mediaQuery?: (id: string) => string } = {},
): object[] {
  const picture =
    op.node.tag === "img"
      ? resolveImageUri(options.mediaBase, op.node.image?.driveFileId ?? "", { doc, imageUri: options.imageUri, mediaQuery: options.mediaQuery })
      : null;
  const plans = paragraphsOf(op.node);
  const at = insertionIndex(doc, op.sectionId, op.index);
  const anchor = anchorFor(doc, at);
  // Typed after the previous paragraph's text (lead) or in front of the next paragraph (trail): either way
  // every new paragraph ends in a newline, the last one borrowing the existing one.
  const typed = anchor.trail
    ? plans.map((plan) => `${plan.text}\n`).join("")
    : `\n${plans.map((plan) => plan.text).join("\n")}`;
  if (picture) {
    // An empty paragraph first, then the picture inside it: the picture takes one index, so the range is two long.
    return [
      { insertText: { text: typed, location: { index: anchor.insertAt } } },
      ...styleRequests(at, plans, anchor.inherits),
      { insertInlineImage: { uri: picture, location: { index: at } } },
      { createNamedRange: { name: `pg/node/${op.node.id}`, range: { startIndex: at, endIndex: at + 2 } } },
    ];
  }
  return [
    { insertText: { text: typed, location: { index: anchor.insertAt } } },
    ...styleRequests(at, plans, anchor.inherits),
    ...nameRequests(op.node.id, at, plans),
    ...(op.node.tag === "ul" || op.node.tag === "ol" ? [] : markRequests(at, plans[0]!.text, op.node.marks)),
  ];
}

/** The table a block's named range covers. */
export function blockTable(doc: DocsDocument, blockId: string): DocsStructuralElement {
  const { start, end } = nodeBounds(doc, blockId);
  const table = (doc.body?.content ?? []).find((el) => el.table && el.startIndex === start)
    ?? (doc.body?.content ?? []).find(
      (el) => el.table && el.startIndex != null && el.endIndex != null && start >= el.startIndex && end <= el.endIndex,
    );
  if (!table?.table) throw new Error(`Live commit could not find the table for ${blockId}`);
  return table;
}

/** Content of one body cell. Row 0 of the table is the block label, so body row `row` is table row `row + 1`. */
export function cellContent(doc: DocsDocument, blockId: string, row: number, col: number): DocsStructuralElement[] {
  const table = blockTable(doc, blockId);
  const content = table.table?.rows?.[row + 1]?.tableCells?.[col]?.content;
  if (!content?.length) throw new Error(`Live commit could not find cell ${blockId}[${row}][${col}]`);
  return content;
}

/** Confirms the destination block and cell exist before a source node is removed. */
export function assertCellDest(doc: DocsDocument, dest: { blockId: string; row: number; col: number }): Block {
  const page = parseDocument(doc);
  let block: Block | undefined;
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.kind === "block" && child.id === dest.blockId) block = child;
    }
  }
  if (!block) throw new Error(`Missing named range for ${dest.blockId}`);
  if (!block.rows[dest.row]?.[dest.col]) throw new Error(`Live commit could not find cell ${dest.blockId}[${dest.row}][${dest.col}]`);
  cellContent(doc, dest.blockId, dest.row, dest.col);
  return block;
}

function cellIsBlank(content: DocsStructuralElement[]): boolean {
  return content.every((el) => {
    if (!el.paragraph) return true;
    if (el.paragraph.bullet) return false;
    if (el.paragraph.elements?.some((part) => part.inlineObjectElement)) return false;
    const text = (el.paragraph.elements ?? []).map((part) => part.textRun?.content ?? "").join("");
    return text.replace(/\n/g, "").length === 0;
  });
}

function paragraphBullet(el: DocsStructuralElement | undefined): boolean {
  return !!el?.paragraph?.bullet;
}

/** Every named range stored for a node, in document order. Lists keep one range per item. */
function nodeRanges(doc: DocsDocument, nodeId: string): Span[] {
  const wanted = `pg/node/${nodeId}`;
  const ranges: Span[] = [];
  for (const [key, group] of Object.entries(doc.namedRanges ?? {})) {
    if (key !== wanted && group?.name !== wanted) continue;
    for (const named of group?.namedRanges ?? []) {
      for (const range of named.ranges ?? []) {
        if (range.startIndex == null || range.endIndex == null || range.endIndex <= range.startIndex) continue;
        ranges.push({ start: range.startIndex, end: range.endIndex });
      }
    }
  }
  if (ranges.length === 0) throw new Error(`Missing named range for ${nodeId}`);
  return ranges.sort((a, b) => a.start - b.start);
}

/** Restore a node's named ranges after an append inside the cell widened them. */
function renameNodeRequests(doc: DocsDocument, nodeId: string): object[] {
  return [
    { deleteNamedRange: { name: `pg/node/${nodeId}` } },
    ...nodeRanges(doc, nodeId).map((range) => ({
      createNamedRange: { name: `pg/node/${nodeId}`, range: { startIndex: range.start, endIndex: range.end } },
    })),
  ];
}

/**
 * Inserts a Prose node into an existing block cell. The cell's mandatory trailing
 * newline is never deleted: an empty cell is filled in place, and a later insert
 * goes in front of the following child or before that last newline.
 *
 * Designed so drag-and-drop reparenting (#433) can reuse the same cell lookup
 * (`blockTable` / `cellContent`) and this writer.
 */
export function insertCellProseRequests(
  doc: DocsDocument,
  op: Extract<Op, { op: "insertCellProse" }>,
  options: { mediaBase?: string; imageUri?: string; mediaQuery?: (id: string) => string } = {},
): object[] {
  const page = parseDocument(doc);
  let block: Block | undefined;
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.kind === "block" && child.id === op.blockId) block = child;
    }
  }
  if (!block) throw new Error(`Missing named range for ${op.blockId}`);
  const cell = block.rows[op.row]?.[op.col];
  if (!cell) throw new Error(`Live commit could not find cell ${op.blockId}[${op.row}][${op.col}]`);
  const content = cellContent(doc, op.blockId, op.row, op.col);
  const first = content[0];
  const last = content[content.length - 1];
  if (first?.startIndex == null || last?.endIndex == null) {
    throw new Error(`Live commit could not find cell ${op.blockId}[${op.row}][${op.col}]`);
  }

  const picture =
    op.node.tag === "img"
      ? resolveImageUri(options.mediaBase, op.node.image?.driveFileId ?? "", { doc, imageUri: options.imageUri, mediaQuery: options.mediaQuery })
      : null;
  const plans = paragraphsOf(op.node);
  const children = cell.children;
  const at = Math.min(Math.max(Number.isFinite(op.index) ? Math.trunc(op.index) : 0, 0), children.length);
  const blank = children.length === 0 && cellIsBlank(content);

  const writePicture = (start: number): object[] => [
    { insertInlineImage: { uri: picture!, location: { index: start } } },
    { createNamedRange: { name: `pg/node/${op.node.id}`, range: { startIndex: start, endIndex: start + 2 } } },
  ];

  const writePlans = (start: number, inheritedBullet: boolean): object[] => [
    ...styleRequests(start, plans, inheritedBullet),
    ...nameRequests(op.node.id, start, plans),
    ...(op.node.tag === "ul" || op.node.tag === "ol" ? [] : markRequests(start, plans[0]!.text, op.node.marks)),
  ];

  if (blank) {
    const start = first.startIndex;
    if (picture) {
      return [...styleRequests(start, plans, paragraphBullet(first)), ...writePicture(start)];
    }
    const typed = plans.map((plan) => plan.text).join("\n");
    return [
      ...(typed ? [{ insertText: { text: typed, location: { index: start } } }] : []),
      ...writePlans(start, paragraphBullet(first)),
    ];
  }

  if (at < children.length) {
    const start = nodeBounds(doc, children[at]!.id).start;
    const neighbor = content.find((el) => el.startIndex === start);
    if (picture) {
      return [
        { insertText: { text: "\n", location: { index: start } } },
        ...styleRequests(start, plans, paragraphBullet(neighbor)),
        ...writePicture(start),
      ];
    }
    const typed = plans.map((plan) => `${plan.text}\n`).join("");
    return [{ insertText: { text: typed, location: { index: start } } }, ...writePlans(start, paragraphBullet(neighbor))];
  }

  // Append: type after the last paragraph's text so the cell's trailing newline stays put.
  const insertAt = last.endIndex - 1;
  const previous = children[children.length - 1];
  const restorePrevious = previous ? renameNodeRequests(doc, previous.id) : [];
  if (picture) {
    const start = last.endIndex; // after the `\n` that closes the previous paragraph, once `\n` is typed
    return [
      { insertText: { text: "\n", location: { index: insertAt } } },
      ...restorePrevious,
      ...styleRequests(start, plans, false),
      ...writePicture(start),
    ];
  }
  const typed = `\n${plans.map((plan) => plan.text).join("\n")}`;
  const start = last.endIndex;
  return [{ insertText: { text: typed, location: { index: insertAt } } }, ...restorePrevious, ...writePlans(start, paragraphBullet(last))];
}

/** Step one for a block: the table itself, empty. Returns where to look for it after the refetch. */
export function insertBlockTable(
  doc: DocsDocument,
  op: Extract<Op, { op: "insertBlock" }>,
): { requests: object[]; from: number } {
  const at = insertionIndex(doc, op.sectionId, op.index);
  const anchor = anchorFor(doc, at);
  const columns = Math.max(1, ...op.block.rows.map((row) => row.length));
  return {
    from: at,
    requests: [
      {
        insertTable: {
          rows: 1 + op.block.rows.length,
          columns,
          // Docs puts a newline in front of the table, so a table typed at the start of the next paragraph
          // lands after it, and one typed at the end of the previous paragraph lands after that line.
          location: { index: anchor.insertAt },
        },
      },
    ],
  };
}

function blockLabel(block: Block): string {
  return oneLine(block.options.length > 0 ? `${block.name} (${block.options.join(", ")})` : block.name);
}

/** The table the first step made: the first one at or after the insertion point. */
export function findInsertedTable(doc: DocsDocument, from: number): DocsStructuralElement {
  const table = (doc.body?.content ?? []).find((el) => el.table && (el.startIndex ?? -1) >= from);
  if (!table || table.startIndex == null || table.endIndex == null) {
    throw new Error("Live commit could not find the table it inserted");
  }
  return table;
}

/** Step two for a block: label, cell text, styles, names and the merged header, on the real indexes. */
export function fillBlockTable(
  table: DocsStructuralElement,
  block: Block,
  options: { mediaBase?: string; mediaQuery?: (id: string) => string } = {},
): object[] {
  const rows = table.table?.rows ?? [];
  const columns = Math.max(1, ...block.rows.map((row) => row.length));
  type Group = { index: number; requests: object[] };
  const groups: Group[] = [];

  const fill = (start: number, plans: ParagraphPlan[]): object[] => [
    { insertText: { text: plans.map((plan) => plan.text).join("\n"), location: { index: start } } },
    ...styleRequests(start, plans, false),
  ];

  const label = rows[0]?.tableCells?.[0]?.content?.[0]?.startIndex;
  if (label == null) throw new Error("Live commit could not find the block's label cell");
  groups.push({ index: label, requests: fill(label, [{ text: blockLabel(block), style: "NORMAL_TEXT" }]) });

  block.rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      const start = rows[r + 1]?.tableCells?.[c]?.content?.[0]?.startIndex;
      if (start == null) throw new Error("Live commit could not find a cell in the table it inserted");
      const perChild = cell.children.map((child) => ({ child, plans: paragraphsOf(child) }));
      const plans = perChild.flatMap((entry) => entry.plans);
      if (plans.length === 0) return;
      const requests = fill(start, plans);
      const pictures: { id: string; pos: number; uri: string }[] = [];
      let pos = start;
      for (const entry of perChild) {
        if (entry.child.tag === "img") {
          // Named after the picture is in, once its final index is known.
          const uri = resolveImageUri(options.mediaBase, entry.child.image?.driveFileId ?? "", { mediaQuery: options.mediaQuery });
          pictures.push({ id: entry.child.id, pos, uri });
        } else {
          requests.push(...nameRequests(entry.child.id, pos, entry.plans));
          if (entry.child.tag !== "ul" && entry.child.tag !== "ol") {
            requests.push(...markRequests(pos, entry.plans[0]!.text, entry.child.marks));
          }
        }
        pos += entry.plans.reduce((sum, plan) => sum + plan.text.length + 1, 0);
      }
      // Each picture takes one index. Insert from the last so the earlier positions hold, then name
      // each one over its picture and paragraph end, shifted by the pictures in front of it.
      for (const picture of [...pictures].reverse()) {
        requests.push({ insertInlineImage: { uri: picture.uri, location: { index: picture.pos } } });
      }
      pictures.forEach((picture, k) => {
        const at = picture.pos + k;
        requests.push({ createNamedRange: { name: `pg/node/${picture.id}`, range: { startIndex: at, endIndex: at + 2 } } });
      });
      groups.push({ index: start, requests });
    });
  });

  // Highest index first, so a cell's insert never moves a cell still to be written.
  groups.sort((a, b) => b.index - a.index);
  const requests: object[] = [];
  // The table's own range is made first; text typed inside it widens it.
  requests.push({
    createNamedRange: {
      name: `pg/node/${block.id}`,
      range: { startIndex: table.startIndex, endIndex: table.endIndex },
    },
  });
  for (const group of groups) requests.push(...group.requests);
  if (columns > 1) {
    requests.push({
      mergeTableCells: {
        tableRange: {
          tableCellLocation: {
            tableStartLocation: { index: table.startIndex },
            rowIndex: 0,
            columnIndex: 0,
          },
          rowSpan: 1,
          columnSpan: columns,
        },
      },
    });
  }
  return requests;
}

/**
 * A new section is a `---` paragraph named pg/section/<id>. It goes in front of the
 * break of the section now at `index`, or at the end of the Doc when `index` is past the last.
 * Before the first section there is no break to put it in front of.
 */
export function insertSectionRequests(doc: DocsDocument, op: Extract<Op, { op: "insertSection" }>): object[] {
  const page = parseDocument(doc);
  const count = page.sections.length;
  const at = Math.min(Math.max(Number.isFinite(op.index) ? Math.trunc(op.index) : 0, 0), count);
  if (at === 0) throw new Error("Live commit cannot add a section before the first one");
  const id = op.id ?? createId("s");
  let target: number;
  if (at < count) {
    target = sectionBreakBounds(doc, page.sections[at].id).start;
  } else {
    const els = doc.body?.content ?? [];
    const last = els[els.length - 1];
    if (!last?.paragraph || last.endIndex == null) throw new Error("Live commit cannot find the end of the Doc");
    target = last.endIndex;
  }
  const anchor = anchorFor(doc, target);
  const plans: ParagraphPlan[] = [{ text: "---", style: "NORMAL_TEXT" }];
  return [
    { insertText: { text: anchor.trail ? "---\n" : "\n---", location: { index: anchor.insertAt } } },
    ...styleRequests(target, plans, anchor.inherits),
    { createNamedRange: { name: `pg/section/${id}`, range: { startIndex: target, endIndex: target + 4 } } },
  ];
}

/**
 * Replaces the picture of a paragraph that sits in a block's cell (#358): the old picture goes,
 * the new one takes its index, and the node's name is put back over the picture and the paragraph end.
 */
export function setBlockImageRequests(
  doc: DocsDocument,
  nodeId: string,
  driveFileId: string,
  options: { mediaBase?: string; mediaQuery?: (id: string) => string } = {},
): object[] {
  const uri = resolveImageUri(options.mediaBase, driveFileId, { doc, mediaQuery: options.mediaQuery });
  const { start } = nodeBounds(doc, nodeId);
  return [
    { deleteContentRange: { range: { startIndex: start, endIndex: start + 1 } } },
    { insertInlineImage: { uri, location: { index: start } } },
    { createNamedRange: { name: `pg/node/${nodeId}`, range: { startIndex: start, endIndex: start + 2 } } },
  ];
}
