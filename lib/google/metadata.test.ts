import assert from "node:assert/strict";
import test from "node:test";
import type { DocsWriter } from "./live";
import { applyMetadataOps, coalesceMetadataOps, fillMetadataTable, findMetadataTable, planMetadataTableInsert } from "./metadata";
import type { DocsDocument, DocsStructuralElement, Op } from "@/lib/page/types";

function para(startIndex: number, text: string, extra: Partial<NonNullable<DocsStructuralElement["paragraph"]>> = {}): DocsStructuralElement {
  return {
    startIndex,
    endIndex: startIndex + text.length + 1,
    paragraph: { elements: [{ textRun: { content: `${text}\n` } }], ...extra },
  };
}

function makeTable(startIndex: number, rows: string[][]): DocsStructuralElement {
  let pos = startIndex + 1;
  const tableRows = rows.map((row) => {
    pos += 1;
    const tableCells = row.map((text) => {
      const p = para(pos + 1, text);
      pos += 1 + (text.length + 1);
      return { content: [p] };
    });
    return { tableCells };
  });
  return { startIndex, endIndex: pos, table: { rows: tableRows } };
}

test("coalesceMetadataOps lowercases keys, collapses newlines, trims values, and keeps last value", () => {
  const ops: Extract<Op, { op: "setMetadata" }>[] = [
    { op: "setMetadata", key: "Title", value: "Old" },
    { op: "setMetadata", key: " ", value: "ignored" },
    { op: "setMetadata", key: "description", value: "Line 1\nLine 2" },
    { op: "setMetadata", key: "title", value: "  New\r\nTitle  " },
  ];
  assert.deepEqual(coalesceMetadataOps(ops), [
    ["title", "New Title"],
    ["description", "Line 1 Line 2"],
  ]);
});

test("findMetadataTable locates top-level metadata table and normalizes keys", () => {
  const table = makeTable(1, [["Metadata", ""], ["Title", "About"], ["Description", "Summary"]]);
  const doc: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, table, para(table.endIndex!, "")] } };
  const found = findMetadataTable(doc);
  assert.ok(found);
  assert.equal(found.startIndex, 1);
  assert.equal(found.endIndex, table.endIndex);
  assert.equal(found.rowCount, 3);
  assert.equal(found.columns, 2);
  assert.deepEqual(found.rows.map((r) => [r.rowIndex, r.key]), [
    [1, "title"],
    [2, "description"],
  ]);
});

test("planMetadataTableInsert chooses safe anchors for blank, heading, bulleted, named, and table-only Docs", () => {
  const blank: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "")] } };
  assert.deepEqual(planMetadataTableInsert(blank, 1), {
    from: 1,
    requests: [{ insertTable: { rows: 2, columns: 2, location: { index: 1 } } }],
  });

  // Trailing paragraph is empty and unbulleted and unnamed -> insert at its start.
  const trailingEmpty: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "Heading"), para(9, "")] },
    namedRanges: { "pg/node/h1": { name: "pg/node/h1", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 9 }] }] } },
  };
  assert.equal(planMetadataTableInsert(trailingEmpty, 2).from, 9);

  // Leading heading with no trailing empty paragraph -> insert before first paragraph.
  const noTrailingEmpty: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "Heading")] },
  };
  assert.deepEqual(planMetadataTableInsert(noTrailingEmpty, 1), {
    from: 1,
    requests: [{ insertTable: { rows: 2, columns: 2, location: { index: 1 } } }],
  });

  // Leading bulleted paragraph -> strip bullet on the empty paragraph before the table.
  const bulleted: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "Item", { bullet: { listId: "kix.l" } })] },
  };
  assert.deepEqual(planMetadataTableInsert(bulleted, 1), {
    from: 1,
    requests: [
      { insertTable: { rows: 2, columns: 2, location: { index: 1 } } },
      { deleteParagraphBullets: { range: { startIndex: 1, endIndex: 2 } } },
    ],
  });

  // First element is a table, last element is a named non-empty paragraph -> insert at endIndex - 1 and restore range.
  const hero = makeTable(1, [["hero"], ["Hi"]]);
  const last = para(hero.endIndex!, "Tail");
  const namedTrailing: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, hero, last] },
    namedRanges: {
      "pg/node/tail": {
        name: "pg/node/tail",
        namedRanges: [{ ranges: [{ startIndex: last.startIndex!, endIndex: last.endIndex! }] }],
      },
    },
  };
  assert.deepEqual(planMetadataTableInsert(namedTrailing, 1), {
    from: last.endIndex! - 1,
    requests: [
      { insertTable: { rows: 2, columns: 2, location: { index: last.endIndex! - 1 } } },
      { deleteNamedRange: { name: "pg/node/tail" } },
      { createNamedRange: { name: "pg/node/tail", range: { startIndex: last.startIndex!, endIndex: last.endIndex! } } },
    ],
  });

  // Table followed by empty bulleted paragraph -> fallback to anyPara with bullet cleanup.
  const tableThenBullet: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, hero, para(hero.endIndex!, "", { bullet: { listId: "kix.l" } })] },
  };
  assert.equal(planMetadataTableInsert(tableThenBullet, 1).from, hero.endIndex!);

  // Wait: also check table-first with non-empty unnamed trailing paragraph vs table-only.
  const tableOnly: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, hero] } };
  assert.throws(() => planMetadataTableInsert(tableOnly, 1), /could not find a paragraph/);
});

test("fillMetadataTable names pg/meta, writes highest index first, and merges header", () => {
  const empty = makeTable(1, [["", ""], ["", ""]]);
  const requests = fillMetadataTable(empty, [["title", "Hello"]]);
  assert.deepEqual(requests[0], { createNamedRange: { name: "pg/meta", range: { startIndex: 1, endIndex: empty.endIndex } } });
  const inserts = requests.filter((r) => "insertText" in r).map((r) => (r as { insertText: { location: { index: number }; text: string } }).insertText);
  assert.deepEqual(
    inserts.map((i) => i.text),
    ["Hello", "title", "metadata"],
  );
  assert.ok(inserts[0]!.location.index > inserts[1]!.location.index && inserts[1]!.location.index > inserts[2]!.location.index);
  assert.deepEqual(requests[requests.length - 1], {
    mergeTableCells: {
      tableRange: {
        tableCellLocation: { tableStartLocation: { index: 1 }, rowIndex: 0, columnIndex: 0 },
        rowSpan: 1,
        columnSpan: 2,
      },
    },
  });

  assert.throws(() => fillMetadataTable({ table: { rows: [] } }, []), /could not find the metadata table/);
  assert.throws(() => fillMetadataTable(makeTable(1, [["", ""]]), [["title", "Hello"]]), /could not find all rows/);
});

test("applyMetadataOps handles no-op clears, 1-column refusal, and deleting the last key with or without pg/meta", async () => {
  const writes: object[][] = [];
  const blank: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "")] } };
  const noopGoogle: DocsWriter = { fetchDocument: async () => blank, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await applyMetadataOps(noopGoogle, "t", "d", blank, [{ op: "setMetadata", key: "description", value: "" }]);
  assert.equal(writes.length, 0);

  const oneCol = makeTable(1, [["metadata"], ["only-key"]]);
  const oneColDoc: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, oneCol, para(oneCol.endIndex!, "")] } };
  const oneColGoogle: DocsWriter = { fetchDocument: async () => oneColDoc, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await assert.rejects(
    () => applyMetadataOps(oneColGoogle, "t", "d", oneColDoc, [{ op: "setMetadata", key: "title", value: "X" }]),
    /two columns/,
  );

  // Deleting the only row in a table that has pg/meta deletes pg/meta before deleteContentRange.
  const twoRow = makeTable(1, [["metadata", ""], ["title", "About"]]);
  const twoRowDoc: DocsDocument = {
    body: { content: [{ startIndex: 0, endIndex: 1 }, twoRow, para(twoRow.endIndex!, "")] },
    namedRanges: { "pg/meta": { name: "pg/meta", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: twoRow.endIndex! }] }] } },
  };
  writes.length = 0;
  const twoRowGoogle: DocsWriter = { fetchDocument: async () => twoRowDoc, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await applyMetadataOps(twoRowGoogle, "t", "d", twoRowDoc, [{ op: "setMetadata", key: "title", value: "" }]);
  assert.deepEqual(writes.slice(), [
    [
      { deleteNamedRange: { name: "pg/meta" } },
      { deleteContentRange: { range: { startIndex: 1, endIndex: twoRow.endIndex } } },
    ],
  ]);

  // Deleting the only row without pg/meta omits deleteNamedRange.
  const noMetaRange: DocsDocument = { body: twoRowDoc.body };
  writes.length = 0;
  const noMetaRangeGoogle: DocsWriter = { fetchDocument: async () => noMetaRange, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await applyMetadataOps(noMetaRangeGoogle, "t", "d", noMetaRange, [{ op: "setMetadata", key: "title", value: "" }]);
  assert.deepEqual(writes.slice(), [[{ deleteContentRange: { range: { startIndex: 1, endIndex: twoRow.endIndex } } }]]);

  // Duplicate rows for the same key: update the last row and delete the earlier duplicate.
  const dupTable = makeTable(1, [["metadata", ""], ["Title", "Old1"], ["title", "Old2"], ["description", "Keep"]]);
  const dupDoc: DocsDocument = { body: { content: [{ startIndex: 0, endIndex: 1 }, dupTable, para(dupTable.endIndex!, "")] } };
  writes.length = 0;
  const dupGoogle: DocsWriter = { fetchDocument: async () => dupDoc, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await applyMetadataOps(dupGoogle, "t", "d", dupDoc, [{ op: "setMetadata", key: "title", value: "Updated" }]);
  assert.equal(writes.length, 2);
  assert.ok(writes[0]!.some((r) => "insertText" in r && (r as { insertText: { text: string } }).insertText.text === "Updated"));
  assert.deepEqual(writes[1]!.slice(), [
    { deleteTableRow: { tableCellLocation: { tableStartLocation: { index: 1 }, rowIndex: 1, columnIndex: 0 } } },
  ]);
});

test("applyMetadataOps creates, updates, and clears slug in the metadata table (#450)", async () => {
  const { MockDocs } = await import("@/lib/dev/mock-docs");
  const { parseDocument } = await import("@/lib/page/parse");
  const mock = new MockDocs();
  const client = mock.client();
  mock.load(
    {
      documentId: "slug-meta",
      title: "Untitled Document",
      body: {
        content: [
          { startIndex: 0, endIndex: 1 },
          para(1, "Welcome", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
        ],
      },
    },
    { id: "slug-meta" },
  );

  let doc = await client.fetchDocument("t", "slug-meta");
  assert.equal(parseDocument(doc).path, "welcome");

  await applyMetadataOps(client, "t", "slug-meta", doc, [{ op: "setMetadata", key: "slug", value: "about" }]);
  doc = await client.fetchDocument("t", "slug-meta");
  assert.equal(parseDocument(doc).metadata.slug, "about");
  assert.equal(parseDocument(doc).path, "about");

  await applyMetadataOps(client, "t", "slug-meta", doc, [{ op: "setMetadata", key: "Slug", value: "/" }]);
  doc = await client.fetchDocument("t", "slug-meta");
  assert.equal(parseDocument(doc).metadata.slug, "/");
  assert.equal(parseDocument(doc).path, "index");

  await applyMetadataOps(client, "t", "slug-meta", doc, [{ op: "setMetadata", key: "slug", value: "" }]);
  doc = await client.fetchDocument("t", "slug-meta");
  assert.equal("slug" in parseDocument(doc).metadata, false);
  assert.equal(parseDocument(doc).path, "welcome");
});
