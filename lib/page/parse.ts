import { normalizeMarks } from "./marks";
import { isSafeId } from "./types";
import type {
  Block,
  Cell,
  Mark,
  DocsDocument,
  DocsStructuralElement,
  Page,
  Prose,
  ProseTag,
  Section,
} from "./types";

type Spec = { name: string; startIndex: number; endIndex: number };

type Walked = {
  metadata: Record<string, string>;
  sections: Section[];
  specs: Spec[];
  /** Ids a named range gave to more than one node (a copy/paste in Docs): id -> how many nodes claimed it. */
  duplicates: Record<string, number>;
};

/** The id of the first section, which has no section break and so no named range. Stable across parses. */
export const FIRST_SECTION_ID = "s_start";

// Ids handed out during the walk in progress. The walk is synchronous, so one slot is enough.
let claimed: Set<string> | null = null;
let duplicated: Record<string, number> | null = null;

/** Pure deterministic 64-bit hash (base36, 10 chars) so unadopted Docs get identical ids across fetches (#451). */
function hashSeed(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i + 1), 0x85ebca6b) >>> 0;
  }
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  return `${h1.toString(36).padStart(7, "0")}${h2.toString(36).padStart(7, "0")}`.slice(0, 10);
}

function deterministicId(prefix: string, seed: string): string {
  let attempt = 0;
  while (true) {
    const candidate = `${prefix}_${hashSeed(attempt === 0 ? seed : `${seed}#${attempt}`)}`;
    if (!claimed || !claimed.has(candidate)) {
      claimed?.add(candidate);
      return candidate;
    }
    attempt += 1;
  }
}

/** Returns `id` the first time it is claimed in a walk, and a deterministic fresh id (recording the clash) after that. */
function claim(id: string | undefined, prefix: string, seed: string): string {
  if (!id) return deterministicId(prefix, seed);
  if (!claimed || !duplicated) return id;
  if (!claimed.has(id)) {
    claimed.add(id);
    return id;
  }
  duplicated[id] = (duplicated[id] ?? 1) + 1;
  return deterministicId(prefix, `${seed}:dup:${duplicated[id]}`);
}

const walkCache = new WeakMap<DocsDocument, Walked>();

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolvePath(doc: DocsDocument, path?: string): string {
  if (path) return path;
  if (doc.title) {
    const slugged = slug(doc.title);
    if (slugged) return slugged;
  }
  return "index";
}

function paragraphText(el: DocsStructuralElement): string {
  let text = "";
  for (const part of el.paragraph?.elements ?? []) {
    if (part.textRun?.content) text += part.textRun.content;
  }
  return text;
}

function structuralText(elements: DocsStructuralElement[] | undefined): string {
  if (!elements) return "";
  let text = "";
  for (const el of elements) text += paragraphText(el);
  return text;
}

function visibleText(el: DocsStructuralElement): string {
  const raw = paragraphText(el);
  return raw.endsWith("\n") ? raw.slice(0, -1) : raw;
}

function hasInlineImage(el: DocsStructuralElement): boolean {
  return !!el.paragraph?.elements?.some((part) => part.inlineObjectElement);
}

function isEmptyStructural(el: DocsStructuralElement): boolean {
  if (el.table) return (el.table.rows ?? []).length === 0;
  if (!el.paragraph) return true;
  if (el.paragraph.bullet) return false;
  if (hasInlineImage(el)) return false;
  return visibleText(el).length === 0;
}

function isSectionBreak(el: DocsStructuralElement): boolean {
  return paragraphText(el).trim() === "---";
}

function tableLabel(el: DocsStructuralElement): string {
  const content = el.table?.rows?.[0]?.tableCells?.[0]?.content;
  return structuralText(content).replace(/\s+/g, " ").trim().toLowerCase();
}

function headingTag(style: string | undefined): ProseTag {
  switch (style) {
    case "HEADING_1":
      return "h1";
    case "HEADING_2":
      return "h2";
    case "HEADING_3":
      return "h3";
    case "HEADING_4":
      return "h4";
    default:
      return "p";
  }
}

function pushSpec(
  specs: Spec[],
  name: string,
  el: { startIndex?: number; endIndex?: number },
): void {
  if (typeof el.startIndex !== "number" || typeof el.endIndex !== "number") return;
  specs.push({ name, startIndex: el.startIndex, endIndex: el.endIndex });
}

function rangeMatches(
  elStart: number,
  elEnd: number,
  rangeStart: number,
  rangeEnd: number,
): boolean {
  const overlaps = rangeStart < elEnd && elStart < rangeEnd;
  if (!overlaps) return false;
  return Math.abs(rangeStart - elStart) <= 1 && Math.abs(rangeEnd - elEnd) <= 1;
}

function namedId(
  doc: DocsDocument,
  elements: DocsStructuralElement[],
  prefix: "pg/node/" | "pg/section/",
): string | undefined {
  let best: { id: string; score: number } | undefined;
  const namedRanges = doc.namedRanges ?? {};
  for (const el of elements) {
    if (typeof el.startIndex !== "number" || typeof el.endIndex !== "number") continue;
    for (const [key, value] of Object.entries(namedRanges)) {
      const name = value.name ?? key;
      if (!name.startsWith(prefix)) continue;
      const id = name.slice(prefix.length);
      if (!isSafeId(id)) continue;
      for (const named of value.namedRanges ?? []) {
        for (const range of named.ranges ?? []) {
          if (typeof range.startIndex !== "number" || typeof range.endIndex !== "number") continue;
          if (!rangeMatches(el.startIndex, el.endIndex, range.startIndex, range.endIndex)) continue;
          const score =
            Math.abs(range.startIndex - el.startIndex) + Math.abs(range.endIndex - el.endIndex);
          if (!best || score < best.score) best = { id, score };
        }
      }
    }
  }
  return best?.id;
}

function spanOf(elements: DocsStructuralElement[]): string {
  const first = elements[0];
  const last = elements[elements.length - 1];
  return `${first?.startIndex ?? ""}:${last?.endIndex ?? ""}`;
}

function nodeId(doc: DocsDocument, elements: DocsStructuralElement[], seed: string): string {
  return claim(namedId(doc, elements, "pg/node/"), "n", `${seed}|${spanOf(elements)}`);
}

function sectionBreakId(doc: DocsDocument, el: DocsStructuralElement, sectionIndex: number): string {
  return claim(namedId(doc, [el], "pg/section/"), "s", `sec:${sectionIndex}|${spanOf([el])}`);
}

function glyphIsNumbered(bullet: { listId?: string }): boolean {
  const extra = bullet as { glyph?: unknown; glyphType?: unknown; glyphSymbol?: unknown };
  const glyph = [extra.glyph, extra.glyphType, extra.glyphSymbol]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
  if (!glyph) return false;
  if (/[0-9]/.test(glyph)) return true;
  return /(decimal|digit|number|alpha|roman|latin)/.test(glyph);
}

function listIsOrdered(group: DocsStructuralElement[]): boolean {
  return group.some((el) => {
    const bullet = el.paragraph?.bullet;
    if (!bullet) return false;
    if ((bullet.listId ?? "").toLowerCase().includes("ol")) return true;
    return glyphIsNumbered(bullet);
  });
}

/** Bold, italic and links of a paragraph's text runs, as offsets into its visible text. */
function paragraphMarks(el: DocsStructuralElement, text: string): Mark[] {
  const marks: Mark[] = [];
  let at = 0;
  for (const part of el.paragraph?.elements ?? []) {
    const content = part.textRun?.content;
    if (!content) continue;
    const start = at;
    const end = Math.min(text.length, at + content.length);
    at += content.length;
    const style = part.textRun?.textStyle;
    if (!style || end <= start) continue;
    if (style.bold) marks.push({ type: "bold", start, end });
    if (style.italic) marks.push({ type: "italic", start, end });
    const url = style.link?.url;
    if (url) marks.push({ type: "link", start, end, href: url });
  }
  return normalizeMarks(text, marks);
}

function parseParagraph(doc: DocsDocument, el: DocsStructuralElement, specs: Spec[], path: string): Prose {
  const text = visibleText(el);
  const tag = headingTag(el.paragraph?.paragraphStyle?.namedStyleType);
  const id = nodeId(doc, [el], `${path}|${tag}|${text.slice(0, 120)}`);
  pushSpec(specs, `pg/node/${id}`, el);
  const marks = paragraphMarks(el, text);
  return {
    kind: "prose",
    id,
    tag,
    text,
    ...(marks.length > 0 ? { marks } : {}),
  };
}

function parseImage(doc: DocsDocument, el: DocsStructuralElement, specs: Spec[], path: string): Prose {
  const part = el.paragraph?.elements?.find((item) => item.inlineObjectElement);
  const objectId = part?.inlineObjectElement?.inlineObjectId ?? "";
  const id = nodeId(doc, [el], `${path}|img|${objectId}`);
  pushSpec(specs, `pg/node/${id}`, el);
  const embedded = doc.inlineObjects?.[objectId]?.inlineObjectProperties?.embeddedObject;
  const alt = embedded?.description?.trim() || embedded?.title?.trim() || "";
  return {
    kind: "prose",
    id,
    tag: "img",
    image: {
      driveFileId: objectId,
      alt,
    },
  };
}

function parseList(doc: DocsDocument, group: DocsStructuralElement[], specs: Spec[], path: string): Prose {
  const tag = listIsOrdered(group) ? "ol" : "ul";
  const items = group.map((el) => visibleText(el));
  const id = nodeId(doc, group, `${path}|${tag}|${items.join("\n").slice(0, 120)}`);
  for (const el of group) pushSpec(specs, `pg/node/${id}`, el);
  return {
    kind: "prose",
    id,
    tag,
    items,
  };
}

function takeList(
  elements: DocsStructuralElement[],
  start: number,
): { group: DocsStructuralElement[]; next: number } {
  const listId = elements[start]?.paragraph?.bullet?.listId;
  const group = [elements[start]];
  let next = start + 1;
  while (next < elements.length) {
    const candidate = elements[next];
    if (candidate.paragraph?.bullet && candidate.paragraph.bullet.listId === listId) {
      group.push(candidate);
      next += 1;
      continue;
    }
    break;
  }
  return { group, next };
}

function parseProseElements(
  doc: DocsDocument,
  elements: DocsStructuralElement[],
  specs: Spec[],
  parentPath: string,
): Prose[] {
  const nodes: Prose[] = [];
  let index = 0;
  while (index < elements.length) {
    const el = elements[index];
    if (isEmptyStructural(el) || el.table) {
      index += 1;
      continue;
    }
    const itemPath = `${parentPath}/i${nodes.length}`;
    if (el.paragraph?.bullet) {
      const taken = takeList(elements, index);
      nodes.push(parseList(doc, taken.group, specs, itemPath));
      index = taken.next;
      continue;
    }
    if (hasInlineImage(el)) {
      nodes.push(parseImage(doc, el, specs, itemPath));
      index += 1;
      continue;
    }
    if (el.paragraph) {
      nodes.push(parseParagraph(doc, el, specs, itemPath));
      index += 1;
      continue;
    }
    index += 1;
  }
  return nodes;
}

function splitBlockLabel(label: string): { name: string; options: string[] } {
  const open = label.indexOf("(");
  if (open === -1) return { name: label, options: [] };
  const close = label.indexOf(")", open + 1);
  if (close === -1) return { name: label, options: [] };
  const name = label.slice(0, open).trim();
  const options = label
    .slice(open + 1, close)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return { name, options };
}

function parseBlock(doc: DocsDocument, el: DocsStructuralElement, specs: Spec[], path: string): Block {
  const rows = el.table?.rows ?? [];
  const label = structuralText(rows[0]?.tableCells?.[0]?.content).replace(/\s+/g, " ").trim();
  const { name, options } = splitBlockLabel(label);
  const id = nodeId(doc, [el], `${path}|block:${label.slice(0, 120)}`);
  pushSpec(specs, `pg/node/${id}`, el);
  const body: Cell[][] = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex].tableCells ?? [];
    body.push(
      cells.map((cell, colIndex) => ({
        id: deterministicId("c", `cell:${id}:${rowIndex - 1}:${colIndex}`),
        children: parseProseElements(doc, cell.content ?? [], specs, `b:${id}/r${rowIndex - 1}/c${colIndex}`),
      })),
    );
  }
  return { kind: "block", id, name, options, rows: body };
}

/** Metadata keys that used to choose presentation. The app stores those now (#56). */
export const PRESENTATION_KEYS = new Set(["template", "theme"]);

function readMetadata(el: DocsStructuralElement, metadata: Record<string, string>): void {
  const rows = el.table?.rows ?? [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex].tableCells ?? [];
    const key = structuralText(cells[0]?.content).trim().toLowerCase();
    // Presentation lives in the app, not the Doc (#56): these rows are ignored.
    if (!key || PRESENTATION_KEYS.has(key)) continue;
    metadata[key] = structuralText(cells[1]?.content).trim();
  }
}

function readSectionStyle(el: DocsStructuralElement): string[] {
  const style: string[] = [];
  for (const row of el.table?.rows ?? []) {
    const cells = row.tableCells ?? [];
    if (cells.length < 2) continue;
    const text = structuralText(cells[1]?.content).trim();
    if (text) style.push(text);
  }
  return style;
}

function computeWalk(doc: DocsDocument): Walked {
  const metadata: Record<string, string> = {};
  const sections: Section[] = [];
  const specs: Spec[] = [];
  claimed = new Set();
  duplicated = {};
  let current: Section = { id: FIRST_SECTION_ID, style: [], children: [] };
  const elements = doc.body?.content ?? [];
  let index = 0;
  while (index < elements.length) {
    const el = elements[index];
    if (isEmptyStructural(el)) {
      index += 1;
      continue;
    }
    const sectionIndex = sections.length;
    const childPath = `s${sectionIndex}/c${current.children.length}`;
    if (el.table) {
      const label = tableLabel(el);
      if (label === "metadata") {
        readMetadata(el, metadata);
        pushSpec(specs, "pg/meta", el);
      } else if (label === "section metadata") {
        current.style = readSectionStyle(el);
      } else {
        current.children.push(parseBlock(doc, el, specs, childPath));
      }
      index += 1;
      continue;
    }
    if (el.paragraph && isSectionBreak(el)) {
      const id = sectionBreakId(doc, el, sectionIndex + 1);
      pushSpec(specs, `pg/section/${id}`, el);
      sections.push(current);
      current = { id, style: [], children: [] };
      index += 1;
      continue;
    }
    if (el.paragraph?.bullet) {
      const taken = takeList(elements, index);
      current.children.push(parseList(doc, taken.group, specs, childPath));
      index = taken.next;
      continue;
    }
    if (hasInlineImage(el)) {
      current.children.push(parseImage(doc, el, specs, childPath));
      index += 1;
      continue;
    }
    if (el.paragraph) {
      current.children.push(parseParagraph(doc, el, specs, childPath));
      index += 1;
      continue;
    }
    index += 1;
  }
  sections.push(current);
  const duplicates = duplicated;
  claimed = null;
  duplicated = null;
  return { metadata, sections, specs, duplicates };
}

function walkDocument(doc: DocsDocument): Walked {
  const cached = walkCache.get(doc);
  if (cached) return structuredClone(cached);
  const walked = computeWalk(doc);
  walkCache.set(doc, walked);
  return structuredClone(walked);
}

export function parseDocument(doc: DocsDocument, path?: string): Page {
  const walked = walkDocument(doc);
  return {
    fileId: doc.documentId || "doc",
    revisionId: doc.revisionId || "r1",
    path: resolvePath(doc, path),
    metadata: walked.metadata,
    sections: walked.sections,
  };
}

export function namedRangeSpecs(doc: DocsDocument): Spec[] {
  return walkDocument(doc).specs;
}

/** Ids that more than one node in the Doc claimed through its named ranges (a copy/paste), with how many did. */
export function duplicateIds(doc: DocsDocument): Record<string, number> {
  return walkDocument(doc).duplicates;
}
