import type { Block, Cell, DocsDocument, DocsStructuralElement, Mark, Page, Prose, Section } from "@/lib/page/types";

/**
 * Turns a Page into Docs-API JSON the mock can load (#264). Indexes match the
 * mock's paragraph/table arithmetic so named ranges land on the right spans.
 */

const HEADING: Record<string, string> = {
  h1: "HEADING_1",
  h2: "HEADING_2",
  h3: "HEADING_3",
  h4: "HEADING_4",
};

type Named = NonNullable<DocsDocument["namedRanges"]>;

type Builder = {
  content: DocsStructuralElement[];
  named: Named;
  pos: number;
  rangeSeq: number;
};

function oneLine(text: string | undefined): string {
  return (text ?? "").replace(/[\r\n]+/g, " ");
}

function nameRange(b: Builder, name: string, start: number, end: number): void {
  if (end <= start) return;
  const id = `kix.seed_nr_${++b.rangeSeq}`;
  (b.named[name] ??= { name, namedRanges: [] }).namedRanges!.push({
    namedRangeId: id,
    ranges: [{ startIndex: start, endIndex: end }],
  });
}

/** Text runs for visible text, splitting on mark boundaries (UTF-16 offsets). */
function runsFor(text: string, marks: Mark[] | undefined): NonNullable<NonNullable<DocsStructuralElement["paragraph"]>["elements"]> {
  if (!text) return [{ textRun: { content: "\n" } }];
  const ends = new Set<number>([0, text.length]);
  for (const mark of marks ?? []) {
    ends.add(Math.max(0, Math.min(text.length, mark.start)));
    ends.add(Math.max(0, Math.min(text.length, mark.end)));
  }
  const points = [...ends].sort((a, c) => a - c);
  const elements: NonNullable<NonNullable<DocsStructuralElement["paragraph"]>["elements"]> = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    const slice = text.slice(start, end);
    const covering = (marks ?? []).filter((m) => m.start <= start && m.end >= end);
    const textStyle: { bold?: boolean; italic?: boolean; link?: { url: string } } = {};
    if (covering.some((m) => m.type === "bold")) textStyle.bold = true;
    if (covering.some((m) => m.type === "italic")) textStyle.italic = true;
    const link = covering.find((m) => m.type === "link" && m.href);
    if (link?.href) textStyle.link = { url: link.href };
    elements.push({
      textRun: {
        content: slice,
        ...(Object.keys(textStyle).length > 0 ? { textStyle } : {}),
      },
    });
  }
  elements.push({ textRun: { content: "\n" } });
  return elements;
}

function paragraphLength(text: string, marks?: Mark[]): number {
  return runsFor(text, marks).reduce((sum, el) => sum + (el.textRun?.content?.length ?? 0), 0);
}

function proseLength(node: Prose): number {
  if (node.tag === "img") return 2;
  if (node.tag === "ul" || node.tag === "ol") {
    const items = node.items && node.items.length > 0 ? node.items : [""];
    return items.reduce((sum, item) => sum + oneLine(item).length + 1, 0);
  }
  return paragraphLength(oneLine(node.text), node.marks);
}

function cellContentLength(children: Prose[]): number {
  if (children.length === 0) return 1;
  return children.reduce((sum, child) => sum + proseLength(child), 0);
}

function tableLength(rows: Cell[][]): number {
  let n = 1;
  for (const row of rows) {
    n += 1;
    for (const cell of row) n += 1 + cellContentLength(cell.children);
  }
  return n;
}

function addParagraph(
  b: Builder,
  text: string,
  options: { style?: string; bullet?: { listId: string }; marks?: Mark[]; nodeId?: string } = {},
): void {
  const start = b.pos;
  const elements = runsFor(text, options.marks);
  const end = start + elements.reduce((sum, el) => sum + (el.textRun?.content?.length ?? 0), 0);
  b.content.push({
    startIndex: start,
    endIndex: end,
    paragraph: {
      elements,
      paragraphStyle: { namedStyleType: options.style ?? "NORMAL_TEXT" },
      ...(options.bullet ? { bullet: options.bullet } : {}),
    },
  });
  b.pos = end;
  if (options.nodeId) nameRange(b, `pg/node/${options.nodeId}`, start, end);
}

function addImage(b: Builder, driveFileId: string, nodeId: string): void {
  const start = b.pos;
  const end = start + 2;
  b.content.push({
    startIndex: start,
    endIndex: end,
    paragraph: {
      elements: [{ inlineObjectElement: { inlineObjectId: driveFileId } }, { textRun: { content: "\n" } }],
      paragraphStyle: { namedStyleType: "NORMAL_TEXT" },
    },
  });
  b.pos = end;
  nameRange(b, `pg/node/${nodeId}`, start, end);
}

function addList(b: Builder, node: Prose): void {
  const items = node.items && node.items.length > 0 ? node.items : [""];
  const listId = `kix.seed_${node.tag}_${node.id}`;
  const start = b.pos;
  for (const item of items) {
    addParagraph(b, oneLine(item), { bullet: { listId } });
  }
  nameRange(b, `pg/node/${node.id}`, start, b.pos);
}

function addProse(b: Builder, node: Prose): void {
  if (node.tag === "img") {
    addImage(b, node.image?.driveFileId || "seed-image", node.id);
    return;
  }
  if (node.tag === "ul" || node.tag === "ol") {
    addList(b, node);
    return;
  }
  addParagraph(b, oneLine(node.text), {
    style: HEADING[node.tag] ?? "NORMAL_TEXT",
    marks: node.marks,
    nodeId: node.id,
  });
}

function cellElements(children: Prose[]): DocsStructuralElement[] {
  if (children.length === 0) {
    return [{ paragraph: { elements: [{ textRun: { content: "\n" } }], paragraphStyle: { namedStyleType: "NORMAL_TEXT" } } }];
  }
  const inner: Builder = { content: [], named: {}, pos: 0, rangeSeq: 0 };
  for (const child of children) addProse(inner, child);
  return inner.content.map((el) => ({ paragraph: el.paragraph! }));
}

function addTable(b: Builder, rows: Cell[][], nodeId?: string): void {
  const columns = Math.max(1, ...rows.map((row) => row.length), 1);
  const padded = rows.map((row) => {
    const cells = [...row];
    while (cells.length < columns) cells.push({ id: `pad_${cells.length}`, children: [] });
    return cells;
  });
  const start = b.pos;
  const end = start + tableLength(padded);
  b.content.push({
    startIndex: start,
    endIndex: end,
    table: {
      rows: padded.map((row) => ({
        tableCells: row.map((cell) => ({ content: cellElements(cell.children) })),
      })),
    },
  });
  b.pos = end;
  if (nodeId) nameRange(b, `pg/node/${nodeId}`, start, end);
  else if (nodeId === undefined && rows[0]?.[0]?.children[0]?.text?.toLowerCase() === "metadata") {
    nameRange(b, "pg/meta", start, end);
  }
}

function addBlock(b: Builder, block: Block): void {
  const columns = Math.max(1, ...block.rows.map((row) => row.length), 1);
  const label = block.options.length > 0 ? `${block.name} (${block.options.join(", ")})` : block.name;
  const header: Cell[] = Array.from({ length: columns }, (_, i) => ({
    id: `${block.id}_h${i}`,
    children: i === 0 ? [{ kind: "prose", id: `${block.id}_label`, tag: "p" as const, text: label }] : [],
  }));
  addTable(b, [header, ...block.rows], block.id);
}

function addMetadata(b: Builder, metadata: Record<string, string>): void {
  const entries = Object.entries(metadata);
  if (entries.length === 0) return;
  const rows: Cell[][] = [
    [{ id: "meta_h", children: [{ kind: "prose", id: "meta_label", tag: "p", text: "metadata" }] }],
    ...entries.map(([key, value], i) => [
      { id: `meta_k${i}`, children: [{ kind: "prose" as const, id: `meta_k${i}_p`, tag: "p" as const, text: key }] },
      { id: `meta_v${i}`, children: [{ kind: "prose" as const, id: `meta_v${i}_p`, tag: "p" as const, text: value }] },
    ]),
  ];
  addTable(b, rows);
}

function addSectionStyle(b: Builder, style: string[]): void {
  if (style.length === 0) return;
  const rows: Cell[][] = [
    [
      { id: "sm_h", children: [{ kind: "prose", id: "sm_label", tag: "p", text: "section metadata" }] },
      { id: "sm_h2", children: [] },
    ],
    ...style.map((value, i) => [
      { id: `sm_k${i}`, children: [{ kind: "prose" as const, id: `sm_k${i}_p`, tag: "p" as const, text: "style" }] },
      { id: `sm_v${i}`, children: [{ kind: "prose" as const, id: `sm_v${i}_p`, tag: "p" as const, text: value }] },
    ]),
  ];
  addTable(b, rows);
}

function addSectionBreak(b: Builder, sectionId: string): void {
  const start = b.pos;
  addParagraph(b, "---");
  nameRange(b, `pg/section/${sectionId}`, start, b.pos);
}

function addSection(b: Builder, section: Section, isFirst: boolean): void {
  if (!isFirst) addSectionBreak(b, section.id);
  addSectionStyle(b, section.style);
  for (const child of section.children) {
    if (child.kind === "block") addBlock(b, child);
    else addProse(b, child);
  }
}

/** Docs-API JSON for `MockDocs.load`, with indexes and named ranges. */
export function pageToDoc(page: Page): DocsDocument {
  const b: Builder = { content: [], named: {}, pos: 1, rangeSeq: 0 };
  const body: DocsStructuralElement[] = [{ startIndex: 0, endIndex: 1 } as DocsStructuralElement];
  if (Object.keys(page.metadata).length > 0) addMetadata(b, page.metadata);
  page.sections.forEach((section, i) => addSection(b, section, i === 0));
  if (b.content.length === 0) addParagraph(b, "");
  body.push(...b.content);
  return {
    documentId: page.fileId,
    revisionId: page.revisionId,
    title: page.metadata.title || page.path || "Untitled",
    body: { content: body },
    namedRanges: b.named,
  };
}
