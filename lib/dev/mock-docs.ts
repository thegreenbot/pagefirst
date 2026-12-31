import { parseDocument } from "@/lib/page/parse";
import type { DocsDocument } from "@/lib/page/types";
import { FOLDER_MIME, FOLDER_TREE_CAP, type DriveFileMeta, type DriveFolderMeta, type DriveMeta, type FolderInfo } from "@/lib/google/docs";
import type { GoogleClient } from "@/lib/google/content-provider";
import type { SpreadsheetMeta } from "@/lib/google/sheets";

/**
 * An in-memory Google Docs backend for local development (#262). It keeps a Doc as paragraphs and tables of
 * characters, hands out Docs-API-shaped JSON with real index arithmetic, and applies the `batchUpdate`
 * request types the app emits, so lib/google/live.ts and commit.ts run unchanged against it.
 *
 * Rules it keeps from Google: a batch is atomic (any bad request leaves the Doc as it was), every paragraph
 * ends in a newline that cannot be deleted at the end of its container, text typed at a named range's start
 * falls outside it, and text typed inside it widens it. Request types it does not model fail loudly.
 */

type Style = { bold?: boolean; italic?: boolean; link?: { url: string } };
/** One character, or one inline object, with the style it carries. */
type Atom = { c: string; style: Style; obj?: string; suggested?: string };
type Para = { kind: "p"; atoms: Atom[]; style: string; bullet?: { listId: string } };
type Cell = { content: Block[]; columnSpan?: number };
type Table = { kind: "t"; rows: Cell[][] };
type Block = Para | Table;
type Named = { id: string; name: string; start: number; end: number };

type MockDoc = {
  id: string;
  title: string;
  revision: number;
  body: Block[];
  named: Named[];
  modifiedTime: string;
  modifiedBy: { name: string; email: string };
  folders: string[];
  trashed?: boolean;
};

type MockFolder = { id: string; name: string; parent?: string; trashed?: boolean; hidden?: boolean; appProperties?: Record<string, string> };

type MockSheet = {
  id: string;
  name: string;
  parent: string;
  trashed: boolean;
  modifiedTime: string;
  appProperties: Record<string, string>;
  tabName: string;
  values: string[][];
  hiddenRows: number[];
  hiddenCols: number[];
};

export class MockDocsError extends Error {
  constructor(status: number, message: string) {
    super(`Docs ${status === 404 ? "read" : "write"} failed (${status}): ${message}`);
  }
}

const OBJECT = "￼";

function emptyPara(style = "NORMAL_TEXT"): Para {
  return { kind: "p", atoms: [{ c: "\n", style: {} }], style };
}

function paraLen(p: Para): number {
  return p.atoms.length;
}

function blockLen(b: Block): number {
  if (b.kind === "p") return paraLen(b);
  let n = 1;
  for (const row of b.rows) {
    n += 1;
    for (const cell of row) n += 1 + listLen(cell.content);
  }
  return n;
}

function listLen(blocks: Block[]): number {
  return blocks.reduce((sum, b) => sum + blockLen(b), 0);
}

/** A paragraph with its start index, and the list that holds it. */
type Located = { p: Para; start: number; end: number; list: Block[]; at: number; listStart: number };

/** Every paragraph in document order, tables included. */
function paragraphs(blocks: Block[], base: number, out: Located[] = []): Located[] {
  let pos = base;
  blocks.forEach((b, at) => {
    if (b.kind === "p") {
      out.push({ p: b, start: pos, end: pos + paraLen(b), list: blocks, at, listStart: base });
    } else {
      let q = pos + 1;
      for (const row of b.rows) {
        q += 1;
        for (const cell of row) {
          paragraphs(cell.content, q + 1, out);
          q += 1 + listLen(cell.content);
        }
      }
    }
    pos += blockLen(b);
  });
  return out;
}

type TableAt = { t: Table; start: number };

function tables(blocks: Block[], base: number, out: TableAt[] = []): TableAt[] {
  let pos = base;
  for (const b of blocks) {
    if (b.kind === "t") {
      out.push({ t: b, start: pos });
      let q = pos + 1;
      for (const row of b.rows) {
        q += 1;
        for (const cell of row) {
          tables(cell.content, q + 1, out);
          q += 1 + listLen(cell.content);
        }
      }
    }
    pos += blockLen(b);
  }
  return out;
}

function bad(index: number, kind: string, why: string): never {
  throw new MockDocsError(400, `Invalid requests[${index}].${kind}: ${why}`);
}

function sameStyle(a: Style, b: Style): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && a.link?.url === b.link?.url;
}

function cleanStyle(style: Style): Style | undefined {
  const out: Style = {};
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.link) out.link = { url: style.link.url };
  return Object.keys(out).length > 0 ? out : undefined;
}

function textAtoms(text: string, style: Style): Atom[] {
  return [...text].map((c) => ({ c, style: { ...style } }));
}

function clone(doc: MockDoc): MockDoc {
  return structuredClone(doc);
}

export type MockDocsOptions = {
  now?: () => Date;
  /** The Drive user a write is attributed to. */
  user?: { name: string; email: string };
  /** Called after a write that changes the store (for optional disk persistence, #268). */
  onChange?: () => void;
};

/** JSON-serializable MockDocs state for `.pagefirst-dev/state.json` (#268). */
export type MockDocsSnapshot = {
  docs: object[];
  folders?: object[];
  log: { fileId: string; requests: object[]; at: string }[];
  sequence: number;
};

/** HTTP statuses the panel can force through `toServiceError` (#267). */
export const DEV_HTTP_FAULTS = [401, 403, 404, 429] as const;
export type DevHttpFault = (typeof DEV_HTTP_FAULTS)[number];

/** Sticky knobs the `/dev` panel turns to force hard-to-reach Google states (#267). */
export type DevSimState = {
  /** Every Google call fails with this status until cleared. */
  httpStatus: DevHttpFault | null;
  /** Delay every Google call by this many milliseconds. */
  slowMs: number;
  /**
   * `batchUpdate` applies the first N requests, keeps that partial Doc (unlike a
   * real atomic Google failure), then throws. Null means normal atomic batches.
   */
  batchFailAfter: number | null;
};

export const DEFAULT_DEV_SIM: DevSimState = { httpStatus: null, slowMs: 0, batchFailAfter: null };

const BATCH_LOG_CAP = 200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let sequence = 0;

/** Applies one batch to a copy of the Doc. Throws without touching the original on the first bad request. */
function applyRequests(doc: MockDoc, requests: object[]): MockDoc {
  const next = clone(doc);
  requests.forEach((request, index) => {
    const entries = Object.entries(request);
    if (entries.length !== 1) bad(index, "request", "exactly one request type is required");
    const [kind, body] = entries[0]! as [string, Record<string, unknown>];
    const handler = HANDLERS[kind];
    if (!handler) throw new MockDocsError(400, `requests[${index}].${kind} is not modelled by the local Docs mock. Add it to lib/dev/mock-docs.ts.`);
    handler(next, body, index);
  });
  return next;
}

function endOfBody(doc: MockDoc): number {
  return 1 + listLen(doc.body);
}

function range(body: Record<string, unknown>, index: number, kind: string): { a: number; b: number } {
  const r = body.range as { startIndex?: number; endIndex?: number } | undefined;
  if (!r || typeof r.startIndex !== "number" || typeof r.endIndex !== "number") bad(index, kind, "range needs startIndex and endIndex");
  if (r.endIndex <= r.startIndex) bad(index, kind, "endIndex must be greater than startIndex");
  return { a: r.startIndex, b: r.endIndex };
}

function locationIndex(body: Record<string, unknown>, index: number, kind: string): number {
  const loc = body.location as { index?: number } | undefined;
  if (!loc || typeof loc.index !== "number") bad(index, kind, "location.index is required");
  return loc.index;
}

/** Named ranges follow an insertion of `n` characters at `at`: ranges starting at `at` fall outside it, ranges around it widen. */
function growNamed(doc: MockDoc, at: number, n: number): void {
  for (const r of doc.named) {
    if (r.start >= at) {
      r.start += n;
      r.end += n;
    } else if (r.end > at) {
      r.end += n;
    }
  }
}

function shrinkNamed(doc: MockDoc, a: number, b: number): void {
  const cut = (p: number) => (p <= a ? p : p >= b ? p - (b - a) : a);
  for (const r of doc.named) {
    r.start = cut(r.start);
    r.end = cut(r.end);
  }
  doc.named = doc.named.filter((r) => r.end > r.start);
}

function paragraphAt(doc: MockDoc, at: number, index: number, kind: string): Located {
  if (at < 1 || at >= endOfBody(doc)) bad(index, kind, `Index ${at} must be less than the end index of the referenced segment, ${endOfBody(doc)}.`);
  const found = paragraphs(doc.body, 1).find((l) => at >= l.start && at < l.end);
  if (!found) bad(index, kind, `Index ${at} is not inside a paragraph (it may be inside a table's structure).`);
  return found;
}

const HANDLERS: Record<string, (doc: MockDoc, body: Record<string, unknown>, index: number) => void> = {
  insertText(doc, body, index) {
    const at = locationIndex(body, index, "insertText");
    const text = body.text;
    if (typeof text !== "string" || text.length === 0) bad(index, "insertText", "text must not be empty");
    const hit = paragraphAt(doc, at, index, "insertText");
    const offset = at - hit.start;
    const inherit = hit.p.atoms[Math.max(0, offset - 1)]?.style ?? {};
    const inserted = textAtoms(text, inherit);
    const atoms = [...hit.p.atoms.slice(0, offset), ...inserted, ...hit.p.atoms.slice(offset)];
    // Split at every newline: each piece keeps the paragraph's style and bullet.
    const pieces: Atom[][] = [];
    let current: Atom[] = [];
    for (const atom of atoms) {
      current.push(atom);
      if (atom.c === "\n" && !atom.obj) {
        pieces.push(current);
        current = [];
      }
    }
    const paras: Para[] = pieces.map((piece) => ({ kind: "p", atoms: piece, style: hit.p.style, ...(hit.p.bullet ? { bullet: { ...hit.p.bullet } } : {}) }));
    hit.list.splice(hit.at, 1, ...paras);
    growNamed(doc, at, text.length);
  },

  insertInlineImage(doc, body, index) {
    const at = locationIndex(body, index, "insertInlineImage");
    const uri = body.uri;
    if (typeof uri !== "string" || !/^https?:\/\//.test(uri)) bad(index, "insertInlineImage", "uri must be an http(s) URL");
    const hit = paragraphAt(doc, at, index, "insertInlineImage");
    const offset = at - hit.start;
    const id = decodeURIComponent(uri.split("?")[0]!.split("/").pop() ?? "image");
    hit.p.atoms.splice(offset, 0, { c: OBJECT, style: {}, obj: id });
    growNamed(doc, at, 1);
  },

  deleteContentRange(doc, body, index) {
    const { a, b } = range(body, index, "deleteContentRange");
    if (a < 1) bad(index, "deleteContentRange", "startIndex must be at least 1");
    const end = endOfBody(doc);
    if (b > end) bad(index, "deleteContentRange", `endIndex ${b} is past the end of the segment (${end}).`);
    // Find the list the range starts in; the range must stay in it.
    const containers: { list: Block[]; base: number }[] = [{ list: doc.body, base: 1 }];
    const visit = (blocks: Block[], base: number) => {
      let pos = base;
      for (const bl of blocks) {
        if (bl.kind === "t") {
          let q = pos + 1;
          for (const row of bl.rows) {
            q += 1;
            for (const cell of row) {
              containers.push({ list: cell.content, base: q + 1 });
              visit(cell.content, q + 1);
              q += 1 + listLen(cell.content);
            }
          }
        }
        pos += blockLen(bl);
      }
    };
    visit(doc.body, 1);
    const inside = containers
      .filter((c) => a >= c.base && b <= c.base + listLen(c.list))
      .sort((x, y) => y.base - x.base)[0];
    if (!inside) bad(index, "deleteContentRange", "the range crosses a table boundary, which the mock does not allow");
    const lastEnd = inside.base + listLen(inside.list);
    if (b === lastEnd && inside.list[inside.list.length - 1]?.kind === "p") {
      bad(index, "deleteContentRange", "The range cannot include the newline character at the end of the segment.");
    }
    const out: Block[] = [];
    let pending: Atom[] | null = null;
    let first = true;
    let pos = inside.base;
    for (const bl of inside.list) {
      const s = pos;
      const e = pos + blockLen(bl);
      pos = e;
      const overlaps = e > a && s < b;
      if (!overlaps) {
        if (pending && bl.kind === "p") {
          out.push({ ...bl, atoms: [...pending, ...bl.atoms] });
          pending = null;
        } else if (pending) {
          bad(index, "deleteContentRange", "cannot join a paragraph to a table");
        } else {
          out.push(bl);
        }
        continue;
      }
      if (bl.kind === "t") {
        if (s < a || e > b || pending) bad(index, "deleteContentRange", "the range covers part of a table");
        first = false;
        continue;
      }
      const head = first ? bl.atoms.slice(0, Math.max(0, a - s)) : [];
      const tail = e > b ? bl.atoms.slice(b - s) : [];
      if (e > b) {
        out.push({ ...bl, atoms: [...(pending ?? []), ...head, ...tail] });
        pending = null;
      } else if (first && head.length > 0) {
        pending = head;
      }
      first = false;
    }
    if (pending) bad(index, "deleteContentRange", "The range cannot include the newline character at the end of the segment.");
    inside.list.splice(0, inside.list.length, ...out);
    shrinkNamed(doc, a, b);
  },

  updateTextStyle(doc, body, index) {
    const { a, b } = range(body, index, "updateTextStyle");
    const style = (body.textStyle ?? {}) as { bold?: boolean; italic?: boolean; link?: { url: string } };
    const fields = String(body.fields ?? "").split(",").map((f) => f.trim()).filter(Boolean);
    if (fields.length === 0) bad(index, "updateTextStyle", "fields must name the properties to change");
    for (const hit of paragraphs(doc.body, 1)) {
      if (hit.end <= a || hit.start >= b) continue;
      for (let i = Math.max(a, hit.start); i < Math.min(b, hit.end); i++) {
        const atom = hit.p.atoms[i - hit.start]!;
        for (const field of fields) {
          if (field === "bold" || field === "italic") {
            if (style[field] === undefined) delete atom.style[field];
            else atom.style[field] = style[field];
          } else if (field === "link") {
            if (style.link === undefined) delete atom.style.link;
            else atom.style.link = { url: style.link.url };
          } else {
            bad(index, "updateTextStyle", `the mock does not model the "${field}" text style`);
          }
        }
      }
    }
  },

  updateParagraphStyle(doc, body, index) {
    const { a, b } = range(body, index, "updateParagraphStyle");
    const style = (body.paragraphStyle ?? {}) as { namedStyleType?: string };
    const fields = String(body.fields ?? "").split(",").map((f) => f.trim());
    if (!fields.includes("namedStyleType")) bad(index, "updateParagraphStyle", "the mock models only the namedStyleType field");
    for (const hit of paragraphs(doc.body, 1)) {
      if (hit.end <= a || hit.start >= b) continue;
      hit.p.style = style.namedStyleType ?? "NORMAL_TEXT";
    }
  },

  createParagraphBullets(doc, body, index) {
    const { a, b } = range(body, index, "createParagraphBullets");
    const preset = String(body.bulletPreset ?? "");
    if (!preset) bad(index, "createParagraphBullets", "bulletPreset is required");
    const listId = `kix.mock_${preset.startsWith("NUMBERED") ? "ol" : "ul"}_${++sequence}`;
    for (const hit of paragraphs(doc.body, 1)) {
      if (hit.end <= a || hit.start >= b) continue;
      hit.p.bullet = { listId };
    }
  },

  deleteParagraphBullets(doc, body, index) {
    const { a, b } = range(body, index, "deleteParagraphBullets");
    for (const hit of paragraphs(doc.body, 1)) {
      if (hit.end <= a || hit.start >= b) continue;
      delete hit.p.bullet;
    }
  },

  createNamedRange(doc, body, index) {
    const name = body.name;
    if (typeof name !== "string" || name.length === 0 || name.length > 256) bad(index, "createNamedRange", "name must be 1 to 256 characters");
    const { a, b } = range(body, index, "createNamedRange");
    if (a < 1 || b > endOfBody(doc)) bad(index, "createNamedRange", `range ${a}-${b} is outside the document`);
    doc.named.push({ id: `kix.mock_nr_${++sequence}`, name, start: a, end: b });
  },

  deleteNamedRange(doc, body, index) {
    const name = body.name;
    const id = body.namedRangeId;
    if (typeof name !== "string" && typeof id !== "string") bad(index, "deleteNamedRange", "name or namedRangeId is required");
    // Google reports a missing name as a request error, not a no-op.
    const before = doc.named.length;
    doc.named = doc.named.filter((r) => (typeof name === "string" ? r.name !== name : r.id !== id));
    if (doc.named.length === before) bad(index, "deleteNamedRange", "no named range matches");
  },

  insertTable(doc, body, index) {
    const at = locationIndex(body, index, "insertTable");
    const rows = body.rows;
    const columns = body.columns;
    if (typeof rows !== "number" || typeof columns !== "number" || rows < 1 || columns < 1) bad(index, "insertTable", "rows and columns must be positive");
    const hit = paragraphAt(doc, at, index, "insertTable");
    const offset = at - hit.start;
    const head: Para = { kind: "p", atoms: [...hit.p.atoms.slice(0, offset), { c: "\n", style: {} }], style: hit.p.style, ...(hit.p.bullet ? { bullet: { ...hit.p.bullet } } : {}) };
    const tail: Para = { kind: "p", atoms: hit.p.atoms.slice(offset), style: hit.p.style, ...(hit.p.bullet ? { bullet: { ...hit.p.bullet } } : {}) };
    const table: Table = {
      kind: "t",
      rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => ({ content: [emptyPara()] }))),
    };
    // The split paragraph's text before the table keeps its style; the table's own cells start plain.
    hit.list.splice(hit.at, 1, head, table, tail);
    growNamed(doc, at, 1 + blockLen(table));
  },

  mergeTableCells(doc, body, index) {
    const tr = body.tableRange as
      | { tableCellLocation?: { tableStartLocation?: { index?: number }; rowIndex?: number; columnIndex?: number }; rowSpan?: number; columnSpan?: number }
      | undefined;
    const start = tr?.tableCellLocation?.tableStartLocation?.index;
    const found = tables(doc.body, 1).find((t) => t.start === start);
    if (!found) bad(index, "mergeTableCells", `no table starts at index ${String(start)}`);
    const cell = found.t.rows[tr?.tableCellLocation?.rowIndex ?? 0]?.[tr?.tableCellLocation?.columnIndex ?? 0];
    if (!cell) bad(index, "mergeTableCells", "the cell is outside the table");
    // Docs keeps the merged cells; the mock only records the span, which is what a reader needs.
    cell.columnSpan = tr?.columnSpan ?? 1;
  },

  insertTableRow(doc, body, index) {
    const loc = body.tableCellLocation as
      | { tableStartLocation?: { index?: number }; rowIndex?: number; columnIndex?: number }
      | undefined;
    const insertBelow = body.insertBelow === true;
    const start = loc?.tableStartLocation?.index;
    const found = tables(doc.body, 1).find((t) => t.start === start);
    if (!found) bad(index, "insertTableRow", `no table starts at index ${String(start)}`);
    const rowIndex = loc?.rowIndex;
    if (typeof rowIndex !== "number" || !Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= found.t.rows.length) {
      bad(index, "insertTableRow", `rowIndex ${String(rowIndex)} is outside the table`);
    }
    const insertAtRow = insertBelow ? rowIndex + 1 : rowIndex;
    let at = found.start + 1;
    for (let r = 0; r < insertAtRow; r++) {
      at += 1;
      for (const cell of found.t.rows[r]!) at += 1 + listLen(cell.content);
    }
    const tableEndBefore = found.start + blockLen(found.t);
    const cols = Math.max(1, ...found.t.rows.map((r) => r.length));
    const newRow: Cell[] = Array.from({ length: cols }, () => ({ content: [emptyPara()] }));
    const rowLen = 1 + cols * 2;
    found.t.rows.splice(insertAtRow, 0, newRow);
    for (const r of doc.named) {
      if (r.start >= at) {
        r.start += rowLen;
        r.end += rowLen;
      } else if (r.end > at || (at === tableEndBefore && r.start <= found.start && r.end === tableEndBefore)) {
        r.end += rowLen;
      }
    }
  },

  deleteTableRow(doc, body, index) {
    const loc = body.tableCellLocation as
      | { tableStartLocation?: { index?: number }; rowIndex?: number; columnIndex?: number }
      | undefined;
    const start = loc?.tableStartLocation?.index;
    const found = tables(doc.body, 1).find((t) => t.start === start);
    if (!found) bad(index, "deleteTableRow", `no table starts at index ${String(start)}`);
    const rowIndex = loc?.rowIndex;
    if (typeof rowIndex !== "number" || !Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= found.t.rows.length) {
      bad(index, "deleteTableRow", `rowIndex ${String(rowIndex)} is outside the table`);
    }
    if (found.t.rows.length <= 1) {
      bad(index, "deleteTableRow", "cannot delete the only row of a table");
    }
    let rowStart = found.start + 1;
    for (let r = 0; r < rowIndex; r++) {
      rowStart += 1;
      for (const cell of found.t.rows[r]!) rowStart += 1 + listLen(cell.content);
    }
    let rowLen = 1;
    for (const cell of found.t.rows[rowIndex]!) rowLen += 1 + listLen(cell.content);
    found.t.rows.splice(rowIndex, 1);
    shrinkNamed(doc, rowStart, rowStart + rowLen);
  },
};

// ---- output ------------------------------------------------------------------------------------------------

function runsOf(p: Para, start: number): object[] {
  const out: object[] = [];
  let pos = start;
  let i = 0;
  while (i < p.atoms.length) {
    const atom = p.atoms[i]!;
    if (atom.obj) {
      out.push({ startIndex: pos, endIndex: pos + 1, inlineObjectElement: { inlineObjectId: atom.obj } });
      pos += 1;
      i += 1;
      continue;
    }
    let j = i;
    let content = "";
    while (j < p.atoms.length && !p.atoms[j]!.obj && sameStyle(p.atoms[j]!.style, atom.style) && p.atoms[j]!.suggested === atom.suggested) {
      content += p.atoms[j]!.c;
      j += 1;
    }
    const textStyle = cleanStyle(atom.style);
    out.push({
      startIndex: pos,
      endIndex: pos + content.length,
      textRun: { content, ...(textStyle ? { textStyle } : {}) },
      ...(atom.suggested ? { suggestedInsertionIds: [atom.suggested] } : {}),
    });
    pos += content.length;
    i = j;
  }
  return out;
}

function elementsOf(blocks: Block[], base: number): object[] {
  const out: object[] = [];
  let pos = base;
  for (const b of blocks) {
    const end = pos + blockLen(b);
    if (b.kind === "p") {
      out.push({
        startIndex: pos,
        endIndex: end,
        paragraph: {
          elements: runsOf(b, pos),
          paragraphStyle: { namedStyleType: b.style },
          ...(b.bullet ? { bullet: { listId: b.bullet.listId } } : {}),
        },
      });
    } else {
      let q = pos + 1;
      const rows = b.rows.map((row) => {
        const rowStart = q;
        q += 1;
        const tableCells = row.map((cell) => {
          const cellStart = q;
          const content = elementsOf(cell.content, q + 1);
          q += 1 + listLen(cell.content);
          return { startIndex: cellStart, endIndex: q, content, ...(cell.columnSpan ? { tableCellStyle: { columnSpan: cell.columnSpan } } : {}) };
        });
        return { startIndex: rowStart, endIndex: q, tableCells };
      });
      // Normalised the way lib/google/docs.ts fetchDocument leaves a table: `rows` holds the rows.
      out.push({ startIndex: pos, endIndex: end, table: { columns: b.rows[0]?.length ?? 0, rows, tableRows: rows } });
    }
    pos = end;
  }
  return out;
}

function render(doc: MockDoc): DocsDocument {
  const groups: Record<string, { name: string; namedRanges: object[] }> = {};
  for (const r of doc.named) {
    (groups[r.name] ??= { name: r.name, namedRanges: [] }).namedRanges.push({
      namedRangeId: r.id,
      name: r.name,
      ranges: [{ startIndex: r.start, endIndex: r.end }],
    });
  }
  return structuredClone({
    documentId: doc.id,
    revisionId: `mock-rev-${doc.revision}`,
    title: doc.title,
    body: { content: [{ startIndex: 0, endIndex: 1, sectionBreak: {} }, ...elementsOf(doc.body, 1)] },
    namedRanges: groups,
  }) as unknown as DocsDocument;
}

// ---- import of Docs JSON -------------------------------------------------------------------------------------

type RawElement = {
  paragraph?: {
    elements?: { textRun?: { content?: string; textStyle?: Style }; inlineObjectElement?: { inlineObjectId?: string }; suggestedInsertionIds?: string[] }[];
    paragraphStyle?: { namedStyleType?: string };
    bullet?: { listId?: string };
  };
  table?: { rows?: unknown; tableRows?: { tableCells?: { content?: RawElement[] }[] }[] };
};

function importBlocks(elements: RawElement[] | undefined): Block[] {
  const out: Block[] = [];
  for (const el of elements ?? []) {
    if (el.paragraph) {
      const atoms: Atom[] = [];
      for (const part of el.paragraph.elements ?? []) {
        const suggested = part.suggestedInsertionIds?.[0];
        if (part.inlineObjectElement) atoms.push({ c: OBJECT, style: {}, obj: part.inlineObjectElement.inlineObjectId ?? "image" });
        else for (const atom of textAtoms(part.textRun?.content ?? "", part.textRun?.textStyle ?? {})) atoms.push(suggested ? { ...atom, suggested } : atom);
      }
      if (atoms.length === 0 || atoms[atoms.length - 1]!.c !== "\n") atoms.push({ c: "\n", style: {} });
      out.push({ kind: "p", atoms, style: el.paragraph.paragraphStyle?.namedStyleType ?? "NORMAL_TEXT", ...(el.paragraph.bullet?.listId ? { bullet: { listId: el.paragraph.bullet.listId } } : {}) });
    } else if (el.table) {
      const raw = (Array.isArray(el.table.tableRows) ? el.table.tableRows : Array.isArray(el.table.rows) ? el.table.rows : []) as { tableCells?: { content?: RawElement[] }[] }[];
      out.push({
        kind: "t",
        rows: raw.map((row) => (row.tableCells ?? []).map((cell) => ({ content: importBlocks(cell.content).length > 0 ? importBlocks(cell.content) : [emptyPara()] }))),
      });
    }
  }
  return out;
}

// ---- the store ----------------------------------------------------------------------------------------------

export type MockBatchLogEntry = {
  fileId: string;
  requests: object[];
  at: string;
  /** Set when a mid-batch fault kept only a prefix of the requested writes. */
  applied?: number;
  failed?: boolean;
};

export class MockDocs {
  private docs = new Map<string, MockDoc>();
  private folders = new Map<string, MockFolder>();
  private sheets = new Map<string, MockSheet>();
  /** Base revision ids for "changed in Doc" without Postgres (#264 seed, #267 panel). */
  private bases = new Map<string, string>();
  private readonly now: () => Date;
  private readonly user: { name: string; email: string };
  /** Sticky fault knobs for the `/dev` panel (#267). */
  private sim: DevSimState = { ...DEFAULT_DEV_SIM };
  private readonly onChange: (() => void) | undefined;
  /** The batchUpdate request bodies most recently accepted, newest last, for the dev panel (#267). */
  readonly log: MockBatchLogEntry[] = [];

  constructor(options: MockDocsOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.user = options.user ?? { name: "Dev User", email: "dev@example.com" };
    this.onChange = options.onChange;
  }

  private changed(): void {
    this.onChange?.();
  }

  private stamp(doc: MockDoc, by = this.user): void {
    doc.revision += 1;
    doc.modifiedTime = this.now().toISOString();
    doc.modifiedBy = by;
  }

  /** Full store for optional disk persistence (#268). */
  snapshot(): MockDocsSnapshot {
    return {
      docs: [...this.docs.values()].map((doc) => structuredClone(doc) as object),
      folders: [...this.folders.values()].map((folder) => structuredClone(folder) as object),
      log: structuredClone(this.log),
      sequence,
    };
  }

  /** Replaces the store. Does not call onChange (boot hydrate / reset). */
  restore(snapshot: MockDocsSnapshot): void {
    this.docs.clear();
    this.folders.clear();
    for (const raw of snapshot.docs) {
      const doc = structuredClone(raw) as MockDoc;
      this.docs.set(doc.id, doc);
    }
    for (const raw of snapshot.folders ?? []) {
      const folder = structuredClone(raw) as MockFolder;
      this.folders.set(folder.id, folder);
    }
    this.log.length = 0;
    this.log.push(...structuredClone(snapshot.log));
    sequence = Math.max(0, Math.floor(snapshot.sequence));
  }

  private get(fileId: string): MockDoc {
    const doc = this.docs.get(fileId);
    if (!doc) throw new MockDocsError(404, `Requested entity was not found: ${fileId}`);
    return doc;
  }

  /** Delay and/or throw before a Google call when the panel has faults armed. */
  private async gate(): Promise<void> {
    if (this.sim.slowMs > 0) await sleep(this.sim.slowMs);
    if (this.sim.httpStatus != null) {
      throw new MockDocsError(this.sim.httpStatus, `Simulated Google ${this.sim.httpStatus}`);
    }
  }

  private pushLog(entry: MockBatchLogEntry): void {
    this.log.push(entry);
    while (this.log.length > BATCH_LOG_CAP) this.log.shift();
  }

  /** Current fault knobs (a copy). */
  getSim(): DevSimState {
    return { ...this.sim };
  }

  /** Merge panel knobs; omit a field to leave it alone, pass null/0 to clear. */
  setSim(patch: Partial<DevSimState>): DevSimState {
    if (patch.httpStatus !== undefined) {
      if (patch.httpStatus !== null && !(DEV_HTTP_FAULTS as readonly number[]).includes(patch.httpStatus)) {
        throw new MockDocsError(400, `httpStatus must be one of ${DEV_HTTP_FAULTS.join(", ")} or null`);
      }
      this.sim.httpStatus = patch.httpStatus;
    }
    if (patch.slowMs !== undefined) {
      if (!Number.isFinite(patch.slowMs) || patch.slowMs < 0 || patch.slowMs > 60_000) {
        throw new MockDocsError(400, "slowMs must be between 0 and 60000");
      }
      this.sim.slowMs = Math.floor(patch.slowMs);
    }
    if (patch.batchFailAfter !== undefined) {
      if (patch.batchFailAfter !== null && (!Number.isInteger(patch.batchFailAfter) || patch.batchFailAfter < 0)) {
        throw new MockDocsError(400, "batchFailAfter must be a non-negative integer or null");
      }
      this.sim.batchFailAfter = patch.batchFailAfter;
    }
    return this.getSim();
  }

  clearSim(): DevSimState {
    this.sim = { ...DEFAULT_DEV_SIM };
    return this.getSim();
  }

  /** Docs currently in memory, for the panel's file pickers. */
  list(): { id: string; title: string; revisionId: string; modifiedTime: string }[] {
    return [...this.docs.values()].map((doc) => ({
      id: doc.id,
      title: doc.title,
      revisionId: `mock-rev-${doc.revision}`,
      modifiedTime: doc.modifiedTime,
    }));
  }

  /** Newest-last slice of recorded batchUpdate bodies. */
  batches(limit = 20): MockBatchLogEntry[] {
    const n = Math.max(0, Math.min(BATCH_LOG_CAP, Math.floor(limit)));
    return this.log.slice(Math.max(0, this.log.length - n)).map((entry) => structuredClone(entry));
  }

  /** Adds a Doc from Docs-API JSON (plain paragraphs and tables, named ranges optional). Replaces one with the same id. */
  load(source: DocsDocument, options: { id?: string; folders?: string[] } = {}): string {
    const id = options.id ?? source.documentId ?? `mockdoc${++sequence}`;
    const named: Named[] = [];
    for (const group of Object.values(source.namedRanges ?? {})) {
      for (const n of group.namedRanges ?? []) {
        for (const r of n.ranges ?? []) {
          if (r.startIndex != null && r.endIndex != null) named.push({ id: n.namedRangeId ?? `kix.mock_nr_${++sequence}`, name: group.name ?? "", start: r.startIndex, end: r.endIndex });
        }
      }
    }
    const body = importBlocks(source.body?.content as RawElement[] | undefined);
    if (body.length === 0 || body[body.length - 1]!.kind !== "p") body.push(emptyPara());
    this.docs.set(id, {
      id,
      title: source.title ?? "Untitled",
      revision: 1,
      body,
      named,
      modifiedTime: this.now().toISOString(),
      modifiedBy: this.user,
      folders: options.folders ?? [],
    });
    this.changed();
    return id;
  }

  /** A new empty Doc, the way Docs creates one. */
  create(title: string, options: { id?: string; folders?: string[] } = {}): DocsDocument {
    const id = options.id ?? `mockdoc${++sequence}`;
    this.docs.set(id, { id, title, revision: 1, body: [emptyPara()], named: [], modifiedTime: this.now().toISOString(), modifiedBy: this.user, folders: options.folders ?? [] });
    this.changed();
    return render(this.get(id));
  }

  reset(): void {
    this.docs.clear();
    this.folders.clear();
    this.sheets.clear();
    this.bases.clear();
    this.log.length = 0;
    this.clearSim();
    this.changed();
  }

  /** Adds or replaces a mock Drive folder the Picker and site listing can use (#439). */
  putFolder(folder: { id: string; name: string; parent?: string; trashed?: boolean; hidden?: boolean; appProperties?: Record<string, string> }): void {
    this.folders.set(folder.id, { ...folder, ...(folder.appProperties ? { appProperties: { ...folder.appProperties } } : {}) });
    this.changed();
  }

  /** Folders the mock Picker can offer. Hidden folders simulate a missing drive.file grant. */
  listFolders(): { id: string; name: string; parent?: string }[] {
    return [...this.folders.values()]
      .filter((folder) => !folder.trashed && !folder.hidden)
      .map((folder) => ({ id: folder.id, name: folder.name, ...(folder.parent ? { parent: folder.parent } : {}) }));
  }

  /** Puts a Doc in folders, creating the Doc's parent list. */
  setDocFolders(fileId: string, folders: string[]): void {
    const doc = this.get(fileId);
    doc.folders = [...folders];
    this.changed();
  }

  hideFolder(folderId: string, hidden = true): void {
    const folder = this.folders.get(folderId);
    if (!folder) throw new MockDocsError(404, `Requested entity was not found: ${folderId}`);
    folder.hidden = hidden;
    this.changed();
  }

  /** Marks a mock folder trashed so managed-folder recovery can be tested. */
  trashFolder(folderId: string, trashed = true): void {
    const folder = this.folders.get(folderId);
    if (!folder) throw new MockDocsError(404, `Requested entity was not found: ${folderId}`);
    folder.trashed = trashed;
    this.changed();
  }

  private managedFolderMeta(folder: MockFolder): DriveFolderMeta {
    return {
      id: folder.id,
      name: folder.name,
      mimeType: FOLDER_MIME,
      trashed: folder.trashed === true,
      parents: folder.parent ? [folder.parent] : [],
      appProperties: { ...(folder.appProperties ?? {}) },
    };
  }

  private folderMeta(folderId: string): DriveFileMeta {
    const folder = this.folders.get(folderId);
    if (!folder || folder.hidden) throw new Error("Drive read failed (404)");
    return { id: folder.id, name: folder.name, mimeType: FOLDER_MIME, trashed: folder.trashed === true };
  }

  has(fileId: string): boolean {
    return this.docs.has(fileId);
  }

  /** Resolved URL path for a mock Doc, matching `parseDocument()` without needing a Docs read per row (#450). */
  resolvedPath(fileId: string): string | null {
    const doc = this.docs.get(fileId);
    return doc ? parseDocument(render(doc)).path : null;
  }

  /** Remembers the current revision as the last Pagefirst snapshot of this Doc. */
  markSnapshot(fileId: string): void {
    const doc = this.get(fileId);
    this.bases.set(fileId, `mock-rev-${doc.revision}`);
  }

  /**
   * Drift relative to `markSnapshot`, when the Doc's revision has moved on.
   * Used by the seed library and the future /dev panel when Postgres is off.
   */
  driftOf(fileId: string): { baseRevisionId: string; modifiedTime: string; modifiedBy: string } | null {
    const doc = this.docs.get(fileId);
    const base = this.bases.get(fileId);
    if (!doc || !base) return null;
    const current = `mock-rev-${doc.revision}`;
    if (base === current) return null;
    return { baseRevisionId: base, modifiedTime: doc.modifiedTime, modifiedBy: doc.modifiedBy.email };
  }

  /** Someone edits the Doc in Google, not through Pagefirst: their text lands at `index`, and the named ranges are theirs to disturb. */
  editExternally(fileId: string, requests: object[], by = { name: "Pat Collaborator", email: "pat@example.com" }): void {
    const doc = this.get(fileId);
    const next = applyRequests(doc, requests);
    this.docs.set(fileId, next);
    this.stamp(next, by);
    this.changed();
  }

  /** Marks every inserted character in paragraph `n` (0-based, document order) as an unaccepted suggestion. */
  suggest(fileId: string, n = 0, id = "suggest.mock1"): void {
    const doc = this.get(fileId);
    const hit = paragraphs(doc.body, 1)[n];
    if (!hit) throw new MockDocsError(400, `paragraph ${n} does not exist`);
    for (const atom of hit.p.atoms) if (atom.c !== "\n") atom.suggested = id;
    this.stamp(doc, { name: "Pat Collaborator", email: "pat@example.com" });
    this.changed();
  }

  /**
   * Suggestion on the first top-level paragraph that has visible text, so a
   * metadata table in front of the page does not steal the mark (#264).
   */
  suggestLead(fileId: string, id = "suggest.mock1"): void {
    const doc = this.get(fileId);
    const hit = paragraphs(doc.body, 1).find((l) => l.list === doc.body && l.p.atoms.some((a) => a.c !== "\n"));
    if (!hit) throw new MockDocsError(400, "no top-level paragraph to mark as a suggestion");
    for (const atom of hit.p.atoms) if (atom.c !== "\n") atom.suggested = id;
    this.stamp(doc, { name: "Pat Collaborator", email: "pat@example.com" });
  }

  /** External edit that prefixes the first top-level paragraph (skips table cells). */
  touchExternally(fileId: string, prefix = "External edit: "): void {
    const doc = this.get(fileId);
    const hit = paragraphs(doc.body, 1).find((l) => l.list === doc.body);
    if (!hit) throw new MockDocsError(400, "no top-level paragraph to edit");
    this.editExternally(fileId, [{ insertText: { text: prefix, location: { index: hit.start } } }]);
  }

  /** The Docs-shaped client the service layer takes. Any token is accepted. */
  client(): GoogleClient {
    return {
      listDocuments: async (_token, folderIds) => {
        await this.gate();
        return [...this.docs.values()]
          .filter((d) => !d.trashed && (!folderIds || d.folders.some((f) => folderIds.includes(f))))
          .map((d) => ({ id: d.id, name: d.title, modifiedTime: d.modifiedTime, ...(d.folders.length ? { parents: [...d.folders] } : {}) }));
      },
      fetchDocument: async (_token, fileId) => {
        await this.gate();
        return render(this.get(fileId));
      },
      createDocument: async (_token, title, folderId) => {
        await this.gate();
        if (folderId) this.folderMeta(folderId);
        return this.create(title, folderId ? { folders: [folderId] } : {});
      },
      getDriveFile: async (_token, fileId): Promise<DriveFileMeta> => {
        await this.gate();
        if (this.folders.has(fileId) || [...this.folders.values()].some((folder) => folder.id === fileId)) return this.folderMeta(fileId);
        const sheet = this.sheets.get(fileId);
        if (sheet) return { id: sheet.id, name: sheet.name, mimeType: "application/vnd.google-apps.spreadsheet", trashed: sheet.trashed };
        const doc = this.docs.get(fileId);
        if (!doc) throw new Error("Drive read failed (404)");
        return { id: doc.id, name: doc.title, mimeType: "application/vnd.google-apps.document", trashed: doc.trashed === true };
      },
      getDriveFolder: async (_token, folderId): Promise<DriveFolderMeta> => {
        await this.gate();
        const folder = this.folders.get(folderId);
        if (!folder || folder.hidden) throw new Error("Drive read failed (404)");
        return this.managedFolderMeta(folder);
      },
      findDriveFoldersByAppProperties: async (_token, props, parentId) => {
        await this.gate();
        this.folderMeta(parentId);
        const entries = Object.entries(props);
        return [...this.folders.values()]
          .filter((folder) => folder.parent === parentId && !folder.hidden)
          .filter((folder) => entries.every(([key, value]) => folder.appProperties?.[key] === value))
          .map((folder) => this.managedFolderMeta(folder));
      },
      createDriveFolder: async (_token, input) => {
        await this.gate();
        this.folderMeta(input.parentId);
        const id = `mockasset${String(++sequence).padStart(6, "0")}`;
        const folder: MockFolder = {
          id,
          name: input.name,
          parent: input.parentId,
          trashed: false,
          appProperties: { ...input.appProperties },
        };
        this.folders.set(id, folder);
        this.changed();
        return this.managedFolderMeta(folder);
      },
      listChildFolders: async (_token, parentId) => {
        await this.gate();
        this.folderMeta(parentId);
        return [...this.folders.values()]
          .filter((folder) => folder.parent === parentId && !folder.trashed && !folder.hidden)
          .map((folder) => ({ id: folder.id, name: folder.name }));
      },
      listFolderTree: async (_token, rootId) => {
        await this.gate();
        const root = this.folderMeta(rootId);
        if (root.trashed) throw new Error("Drive read failed (404)");
        const folderIds = [rootId];
        const folders: Record<string, FolderInfo> = { [rootId]: { name: root.name } };
        const queue = [rootId];
        while (queue.length && folderIds.length < FOLDER_TREE_CAP) {
          const parent = queue.shift()!;
          for (const child of [...this.folders.values()].filter((folder) => folder.parent === parent && !folder.trashed && !folder.hidden)) {
            if (folderIds.length >= FOLDER_TREE_CAP) break;
            if (folders[child.id]) continue;
            folderIds.push(child.id);
            folders[child.id] = { name: child.name, parent };
            queue.push(child.id);
          }
        }
        return { folderIds, folders };
      },
      folderNames: async (_token, folderIds) => {
        await this.gate();
        const found: Record<string, FolderInfo> = {};
        for (const id of folderIds.slice(0, 25)) {
          const folder = this.folders.get(id);
          if (folder && !folder.hidden && !folder.trashed) found[id] = { name: folder.name, ...(folder.parent ? { parent: folder.parent } : {}) };
        }
        return found;
      },
      moveFile: async (_token, fileId, toFolderId) => {
        await this.gate();
        this.folderMeta(toFolderId);
        const doc = this.get(fileId);
        doc.folders = [toFolderId];
        this.changed();
      },
      batchUpdate: async (_token, fileId, requests) => {
        await this.gate();
        const doc = this.get(fileId);
        const failAfter = this.sim.batchFailAfter;
        if (failAfter != null) {
          const applied = requests.slice(0, failAfter);
          if (applied.length > 0) {
            const next = applyRequests(doc, applied);
            this.docs.set(fileId, next);
            this.stamp(next);
            this.pushLog({
              fileId,
              requests: structuredClone(applied),
              at: next.modifiedTime,
              applied: applied.length,
              failed: true,
            });
            this.changed();
          } else {
            this.pushLog({
              fileId,
              requests: [],
              at: this.now().toISOString(),
              applied: 0,
              failed: true,
            });
          }
          throw new MockDocsError(500, `Simulated batchUpdate failure after ${failAfter} request(s)`);
        }
        const next = applyRequests(doc, requests);
        this.docs.set(fileId, next);
        this.stamp(next);
        this.pushLog({ fileId, requests: structuredClone(requests), at: next.modifiedTime });
        this.changed();
        return {};
      },
      parentsOf: async (_token, fileId) => {
        await this.gate();
        const sheet = this.sheets.get(fileId);
        if (sheet) return sheet.trashed ? [] : [sheet.parent];
        const folder = this.folders.get(fileId);
        if (folder) return folder.parent ? [folder.parent] : [];
        return [...this.get(fileId).folders];
      },
      driveMeta: async (_token, fileId): Promise<DriveMeta> => {
        await this.gate();
        const sheet = this.sheets.get(fileId);
        if (sheet) return { modifiedTime: sheet.modifiedTime, lastModifiedBy: { name: this.user.name, email: this.user.email } };
        const doc = this.get(fileId);
        return { modifiedTime: doc.modifiedTime, lastModifiedBy: { name: doc.modifiedBy.name, email: doc.modifiedBy.email } };
      },
      createSpreadsheet: async (_token, input) => {
        await this.gate();
        this.folderMeta(input.parentId);
        const id = `mocksheet${String(++sequence).padStart(6, "0")}`;
        this.sheets.set(id, {
          id,
          name: input.name,
          parent: input.parentId,
          trashed: false,
          modifiedTime: this.now().toISOString(),
          appProperties: { ...input.appProperties },
          tabName: "Sheet1",
          values: [],
          hiddenRows: [],
          hiddenCols: [],
        });
        this.changed();
        return { id };
      },
      copySpreadsheet: async (_token, fileId, input) => {
        await this.gate();
        const source = this.sheets.get(fileId);
        if (!source || source.trashed) throw new Error("Drive write failed (404)");
        this.folderMeta(input.parentId);
        const id = `mocksheet${String(++sequence).padStart(6, "0")}`;
        this.sheets.set(id, {
          ...structuredClone(source),
          id,
          name: input.name,
          parent: input.parentId,
          trashed: false,
          modifiedTime: this.now().toISOString(),
          appProperties: { ...input.appProperties },
        });
        this.changed();
        return { id };
      },
      trashSpreadsheet: async (_token, fileId) => {
        await this.gate();
        const sheet = this.sheets.get(fileId);
        if (sheet) {
          sheet.trashed = true;
          this.changed();
        }
      },
      getSpreadsheet: async (_token, fileId): Promise<SpreadsheetMeta> => {
        await this.gate();
        const sheet = this.sheets.get(fileId);
        if (!sheet || sheet.trashed) throw new Error("Sheets read failed (404)");
        return {
          spreadsheetId: sheet.id,
          tabs: [{ sheetId: 0, title: sheet.tabName, hidden: false, hiddenRows: [...sheet.hiddenRows], hiddenCols: [...sheet.hiddenCols] }],
        };
      },
      getSheetValues: async (_token, fileId) => {
        await this.gate();
        const sheet = this.sheets.get(fileId);
        if (!sheet || sheet.trashed) throw new Error("Sheets read failed (404)");
        return sheet.values.map((row) => [...row]);
      },
      batchGetSheetValues: async (_token, requests) => {
        await this.gate();
        return requests.map((request) => {
          const sheet = this.sheets.get(request.fileId);
          if (!sheet || sheet.trashed) throw new Error("Sheets read failed (404)");
          return sheet.values.map((row) => [...row]);
        });
      },
      updateSheetValues: async (_token, fileId, range, values) => {
        await this.gate();
        void range;
        const sheet = this.sheets.get(fileId);
        if (!sheet || sheet.trashed) throw new Error("Sheets write failed (404)");
        sheet.values = values.map((row) => row.map((cell) => String(cell)));
        sheet.modifiedTime = this.now().toISOString();
        this.changed();
      },
      batchUpdateSpreadsheet: async () => {
        await this.gate();
      },
    };
  }
}
