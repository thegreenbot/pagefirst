import { cellSpan, replaceSpan, textOf, type Span } from "@/lib/google/commit";
import { findInsertedTable, oneLine } from "@/lib/google/insert";
import type { DocsWriter } from "@/lib/google/live";
import type { DocsDocument, DocsStructuralElement, Op } from "@/lib/page/types";

export type MetadataRow = {
  rowIndex: number;
  key: string;
  valueSpan: Span | null;
};

export type MetadataTable = {
  element: DocsStructuralElement;
  startIndex: number;
  endIndex: number;
  rowCount: number;
  columns: number;
  rows: MetadataRow[];
};

/** Deduplicates `setMetadata` ops by normalized lowercase key, keeping the latest value. */
export function coalesceMetadataOps(ops: readonly Extract<Op, { op: "setMetadata" }>[]): [string, string][] {
  const merged = new Map<string, string>();
  for (const op of ops) {
    const key = op.key.trim().toLowerCase();
    if (!key) continue;
    merged.set(key, oneLine(op.value).trim());
  }
  return [...merged.entries()];
}

function isMetadataHeader(el: DocsStructuralElement): boolean {
  const header = textOf(el.table?.rows?.[0]?.tableCells?.[0]?.content).replace(/\s+/g, " ").trim().toLowerCase();
  return header === "metadata";
}

/** Finds the first top-level `metadata` table in the Doc. */
export function findMetadataTable(doc: DocsDocument): MetadataTable | null {
  for (const el of doc.body?.content ?? []) {
    if (!el.table || !isMetadataHeader(el)) continue;
    if (el.startIndex == null || el.endIndex == null) continue;
    const tableRows = el.table.rows ?? [];
    const columns = Math.max(0, ...tableRows.map((row) => (row.tableCells ?? []).length));
    const rows: MetadataRow[] = [];
    for (let rowIndex = 1; rowIndex < tableRows.length; rowIndex++) {
      const cells = tableRows[rowIndex]?.tableCells ?? [];
      rows.push({
        rowIndex,
        key: textOf(cells[0]?.content).trim().toLowerCase(),
        valueSpan: cellSpan(cells[1]?.content),
      });
    }
    return {
      element: el,
      startIndex: el.startIndex,
      endIndex: el.endIndex,
      rowCount: tableRows.length,
      columns,
      rows,
    };
  }
  return null;
}

function hasNamedRangeSpanning(doc: DocsDocument, start: number, end: number): boolean {
  for (const group of Object.values(doc.namedRanges ?? {})) {
    for (const named of group?.namedRanges ?? []) {
      for (const range of named.ranges ?? []) {
        if (range.startIndex != null && range.endIndex != null && range.startIndex <= start && range.endIndex >= end) {
          return true;
        }
      }
    }
  }
  return false;
}

function hasNamedRange(doc: DocsDocument, name: string): boolean {
  return Object.entries(doc.namedRanges ?? {}).some(([key, group]) => key === name || group?.name === name);
}

function isEmptyUnbulletedPara(el: DocsStructuralElement): boolean {
  if (!el.paragraph || el.paragraph.bullet) return false;
  if (el.paragraph.elements?.some((part) => part.inlineObjectElement)) return false;
  return textOf([el]).replace(/\n/g, "").length === 0;
}

function restoreSpanningNamedRanges(doc: DocsDocument, insertAt: number): object[] {
  const requests: object[] = [];
  for (const [key, group] of Object.entries(doc.namedRanges ?? {})) {
    const name = group?.name ?? key;
    if (!name.startsWith("pg/node/") && !name.startsWith("pg/section/")) continue;
    const validRanges: { startIndex: number; endIndex: number }[] = [];
    let spansInsert = false;
    for (const named of group?.namedRanges ?? []) {
      for (const range of named.ranges ?? []) {
        if (range.startIndex == null || range.endIndex == null || range.endIndex <= range.startIndex) continue;
        validRanges.push({ startIndex: range.startIndex, endIndex: range.endIndex });
        if (range.startIndex < insertAt && range.endIndex > insertAt) spansInsert = true;
      }
    }
    if (!spansInsert) continue;
    requests.push({ deleteNamedRange: { name } });
    for (const range of validRanges) {
      requests.push({ createNamedRange: { name, range } });
    }
  }
  return requests;
}

/**
 * Picks the safest top-level paragraph anchor to insert a new `metadata` table
 * with `1 + entryCount` rows and 2 columns.
 */
export function planMetadataTableInsert(doc: DocsDocument, entryCount: number): { requests: object[]; from: number } {
  const els = (doc.body?.content ?? []).filter((el) => el.paragraph || el.table);
  const first = els[0];
  const last = els[els.length - 1];

  let insertAt: number | null = null;
  const trailing: object[] = [];

  if (
    last &&
    last.startIndex != null &&
    last.endIndex != null &&
    isEmptyUnbulletedPara(last) &&
    !hasNamedRangeSpanning(doc, last.startIndex, last.endIndex)
  ) {
    insertAt = last.startIndex;
  } else if (first?.paragraph && first.startIndex != null) {
    insertAt = first.startIndex;
    if (first.paragraph.bullet) {
      trailing.push({ deleteParagraphBullets: { range: { startIndex: insertAt, endIndex: insertAt + 1 } } });
    }
  } else if (last?.paragraph && last.endIndex != null) {
    insertAt = last.endIndex - 1;
    trailing.push(...restoreSpanningNamedRanges(doc, insertAt));
  } else {
    const anyPara = els.find((el) => el.paragraph && el.startIndex != null);
    if (anyPara && anyPara.startIndex != null) {
      insertAt = anyPara.startIndex;
      if (anyPara.paragraph?.bullet) {
        trailing.push({ deleteParagraphBullets: { range: { startIndex: insertAt, endIndex: insertAt + 1 } } });
      }
    }
  }

  if (insertAt === null) {
    throw new Error("Live commit could not find a paragraph to insert metadata table");
  }

  return {
    from: insertAt,
    requests: [
      {
        insertTable: {
          rows: 1 + entryCount,
          columns: 2,
          location: { index: insertAt },
        },
      },
      ...trailing,
    ],
  };
}

/** Step two after creating a `metadata` table: name it, populate cells, and merge the header. */
export function fillMetadataTable(table: DocsStructuralElement, entries: readonly [string, string][]): object[] {
  if (table.startIndex == null || table.endIndex == null) {
    throw new Error("Live commit could not find the metadata table it inserted");
  }
  const rows = table.table?.rows ?? [];
  if (rows.length < 1 + entries.length) {
    throw new Error("Live commit could not find all rows in the metadata table it inserted");
  }

  const inserts: { index: number; text: string }[] = [];
  const pushCell = (rowIndex: number, colIndex: number, text: string) => {
    const start = rows[rowIndex]?.tableCells?.[colIndex]?.content?.[0]?.startIndex;
    if (start == null) {
      throw new Error(`Live commit could not find metadata cell [${rowIndex}][${colIndex}]`);
    }
    if (text.length > 0) inserts.push({ index: start, text });
  };

  pushCell(0, 0, "metadata");
  entries.forEach(([key, value], i) => {
    pushCell(i + 1, 0, key);
    pushCell(i + 1, 1, value);
  });

  inserts.sort((a, b) => b.index - a.index);
  return [
    {
      createNamedRange: {
        name: "pg/meta",
        range: { startIndex: table.startIndex, endIndex: table.endIndex },
      },
    },
    ...inserts.map((item) => ({ insertText: { text: item.text, location: { index: item.index } } })),
    {
      mergeTableCells: {
        tableRange: {
          tableCellLocation: {
            tableStartLocation: { index: table.startIndex },
            rowIndex: 0,
            columnIndex: 0,
          },
          rowSpan: 1,
          columnSpan: 2,
        },
      },
    },
  ];
}

/**
 * Applies a batch of `setMetadata` ops to a Google Doc (#449):
 * creates a `metadata` table if absent, updates existing keys (case-insensitive),
 * appends missing key rows, and deletes cleared keys (or the whole table if empty).
 */
export async function applyMetadataOps(
  google: DocsWriter,
  token: string,
  fileId: string,
  startDoc: DocsDocument,
  ops: readonly Extract<Op, { op: "setMetadata" }>[],
): Promise<void> {
  const desired = coalesceMetadataOps(ops);
  if (desired.length === 0) return;

  let doc = startDoc;
  let table = findMetadataTable(doc);

  if (!table) {
    const toCreate = desired.filter(([, value]) => value !== "");
    if (toCreate.length === 0) return;
    const plan = planMetadataTableInsert(doc, toCreate.length);
    await google.batchUpdate(token, fileId, plan.requests);
    doc = await google.fetchDocument(token, fileId);
    const inserted = findInsertedTable(doc, plan.from);
    await google.batchUpdate(token, fileId, fillMetadataTable(inserted, toCreate));
    return;
  }

  const toUpdate: { span: Span; value: string }[] = [];
  const toInsert: [string, string][] = [];
  const deleteKeys = new Set<string>();
  const duplicateRowsToDelete = new Set<number>();

  for (const [key, value] of desired) {
    const matches = table.rows.filter((row) => row.key === key);
    if (value === "") {
      if (matches.length > 0) deleteKeys.add(key);
      continue;
    }
    if (matches.length > 0) {
      const target = matches[matches.length - 1]!;
      if (!target.valueSpan) throw new Error(`Metadata key not found: ${key}`);
      toUpdate.push({ span: target.valueSpan, value });
      for (let i = 0; i < matches.length - 1; i++) {
        duplicateRowsToDelete.add(matches[i]!.rowIndex);
      }
    } else {
      toInsert.push([key, value]);
    }
  }

  const hasDeletes = deleteKeys.size > 0 || duplicateRowsToDelete.size > 0;

  // Phase 1: in-place updates for keys that already have a row.
  if (toUpdate.length > 0) {
    const groups = toUpdate
      .map((item) => ({
        index: item.span.startIndex,
        requests: replaceSpan(item.span.startIndex, item.span.endIndex, item.value),
      }))
      .sort((a, b) => b.index - a.index);
    await google.batchUpdate(token, fileId, groups.flatMap((group) => group.requests));
    if (toInsert.length > 0 || hasDeletes) {
      doc = await google.fetchDocument(token, fileId);
      table = findMetadataTable(doc);
      if (!table) throw new Error("Live commit could not find the metadata table");
    }
  }

  // Phase 2: append rows for missing keys.
  if (toInsert.length > 0) {
    if (table.columns < 2) throw new Error("Metadata table must have two columns");
    const beforeRows = table.rowCount;
    const appendRequests = toInsert.map(() => ({
      insertTableRow: {
        tableCellLocation: {
          tableStartLocation: { index: table!.startIndex },
          rowIndex: beforeRows - 1,
          columnIndex: 0,
        },
        insertBelow: true,
      },
    }));
    await google.batchUpdate(token, fileId, appendRequests);
    doc = await google.fetchDocument(token, fileId);
    table = findMetadataTable(doc);
    if (!table || table.rowCount < beforeRows + toInsert.length) {
      throw new Error("Live commit could not find the rows appended to the metadata table");
    }
    const rawRows = table.element.table?.rows ?? [];
    const inserts: { index: number; text: string }[] = [];
    toInsert.forEach(([key, value], i) => {
      const cells = rawRows[beforeRows + i]?.tableCells ?? [];
      const keyStart = cells[0]?.content?.[0]?.startIndex;
      const valStart = cells[1]?.content?.[0]?.startIndex;
      if (keyStart == null || valStart == null) {
        throw new Error(`Live commit could not find appended metadata cell for ${key}`);
      }
      if (key.length > 0) inserts.push({ index: keyStart, text: key });
      if (value.length > 0) inserts.push({ index: valStart, text: value });
    });
    inserts.sort((a, b) => b.index - a.index);
    if (inserts.length > 0) {
      await google.batchUpdate(
        token,
        fileId,
        inserts.map((item) => ({ insertText: { text: item.text, location: { index: item.index } } })),
      );
    }
    if (hasDeletes) {
      doc = await google.fetchDocument(token, fileId);
      table = findMetadataTable(doc);
      if (!table) throw new Error("Live commit could not find the metadata table");
    }
  }

  // Phase 3: delete cleared keys and any duplicate rows collapsed during Phase 1.
  if (!hasDeletes) return;
  const rowsToDelete = new Set<number>(duplicateRowsToDelete);
  for (const row of table.rows) {
    if (deleteKeys.has(row.key)) rowsToDelete.add(row.rowIndex);
  }
  const rowIndices = [...rowsToDelete].sort((a, b) => b - a);
  if (rowIndices.length === 0) return;

  const hasTopParagraph = (doc.body?.content ?? []).some((el) => Boolean(el.paragraph));
  if (table.rowCount - rowIndices.length <= 1 && hasTopParagraph) {
    const deleteRequests: object[] = [];
    if (hasNamedRange(doc, "pg/meta")) deleteRequests.push({ deleteNamedRange: { name: "pg/meta" } });
    deleteRequests.push({ deleteContentRange: { range: { startIndex: table.startIndex, endIndex: table.endIndex } } });
    await google.batchUpdate(token, fileId, deleteRequests);
    return;
  }

  const deleteRowRequests = rowIndices.map((rowIndex) => ({
    deleteTableRow: {
      tableCellLocation: {
        tableStartLocation: { index: table!.startIndex },
        rowIndex,
        columnIndex: 0,
      },
    },
  }));
  await google.batchUpdate(token, fileId, deleteRowRequests);
}
