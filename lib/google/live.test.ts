import assert from "node:assert/strict";
import test from "node:test";
import { insertSectionRequests } from "./insert";
import { removeRequests, setBlockOptionsRequests, setTagRequests } from "./edit";
import { commitOpsLive, foldInserts, type DocsWriter } from "./live";
import { fillBlockTable, findInsertedTable, insertBlockTable, insertProseRequests } from "./insert";
import type { Block, DocsDocument, DocsStructuralElement, Op, Prose } from "@/lib/page/types";

function para(startIndex: number, text: string, extra: Partial<NonNullable<DocsStructuralElement["paragraph"]>> = {}): DocsStructuralElement {
  return {
    startIndex,
    endIndex: startIndex + text.length + 1,
    paragraph: { elements: [{ textRun: { content: `${text}\n` } }], ...extra },
  };
}

/** A new Doc: the opening section break and one empty paragraph. */
function blankDoc(): DocsDocument {
  return { documentId: "d", revisionId: "r", title: "T", body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "")] } };
}

/** An h1 at 1..7, a table at 7..30 and a closing empty paragraph. */
function docWithTable(): DocsDocument {
  return {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "Title"),
        {
          startIndex: 7,
          endIndex: 30,
          table: { rows: [{ tableCells: [{ content: [para(9, "hero")] }] }] },
        },
        para(30, ""),
      ],
    },
    namedRanges: {
      "pg/node/h": { name: "pg/node/h", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] },
      "pg/node/t": { name: "pg/node/t", namedRanges: [{ ranges: [{ startIndex: 7, endIndex: 30 }] }] },
    },
  };
}

const prose = (id: string, text: string, tag: Prose["tag"] = "p"): Prose => ({ kind: "prose", id, tag, text });

test("insertProse into a new Doc types the paragraph in front of the empty one and names it", () => {
  const op: Extract<Op, { op: "insertProse" }> = { op: "insertProse", sectionId: "s_start", index: 0, node: prose("n1", "Hello", "h1") };
  assert.deepEqual(insertProseRequests(blankDoc(), op), [
    { insertText: { text: "Hello\n", location: { index: 1 } } },
    {
      updateParagraphStyle: {
        range: { startIndex: 1, endIndex: 7 },
        paragraphStyle: { namedStyleType: "HEADING_1" },
        fields: "namedStyleType",
      },
    },
    { createNamedRange: { name: "pg/node/n1", range: { startIndex: 1, endIndex: 7 } } },
  ]);
});

test("insertProse at the end of a section after a table goes at the end of the paragraph that follows it", () => {
  const op: Extract<Op, { op: "insertProse" }> = { op: "insertProse", sectionId: "s_start", index: 2, node: prose("n2", "Bye") };
  const requests = insertProseRequests(docWithTable(), op);
  assert.deepEqual(requests[0], { insertText: { text: "Bye\n", location: { index: 30 } } });
});

test("insertProse before a table puts the paragraph at the end of the paragraph before it", () => {
  const doc = docWithTable();
  const op: Extract<Op, { op: "insertProse" }> = { op: "insertProse", sectionId: "s_start", index: 1, node: prose("n3", "Mid") };
  const requests = insertProseRequests(doc, op);
  assert.deepEqual(requests[0], { insertText: { text: "\nMid", location: { index: 6 } } });
  assert.deepEqual(requests[requests.length - 1], {
    createNamedRange: { name: "pg/node/n3", range: { startIndex: 7, endIndex: 11 } },
  });
});

test("a list becomes bullets and a plain paragraph beside a list drops the inherited bullet", () => {
  const list: Prose = { kind: "prose", id: "l", tag: "ul", items: ["a", "bb"] };
  const op: Extract<Op, { op: "insertProse" }> = { op: "insertProse", sectionId: "s_start", index: 0, node: list };
  const requests = insertProseRequests(blankDoc(), op) as { createParagraphBullets?: unknown; createNamedRange?: unknown }[];
  assert.equal((requests[0] as { insertText: { text: string } }).insertText.text, "a\nbb\n");
  assert.deepEqual(requests.find((r) => r.createParagraphBullets)?.createParagraphBullets, {
    range: { startIndex: 1, endIndex: 6 },
    bulletPreset: "BULLET_DISC_CIRCLE_SQUARE",
  });
  assert.equal(requests.filter((r) => r.createNamedRange).length, 2);

  const bulleted = blankDoc();
  bulleted.body!.content![1] = para(1, "x", { bullet: { listId: "kix.l" } });
  bulleted.namedRanges = { "pg/node/x": { name: "pg/node/x", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 3 }] }] } };
  const plain: Extract<Op, { op: "insertProse" }> = { op: "insertProse", sectionId: "s_start", index: 0, node: prose("p", "hi") };
  assert.ok(insertProseRequests(bulleted, plain).some((r) => "deleteParagraphBullets" in r));
});

test("an image cannot be inserted live without APP_URL", async () => {
  const google: DocsWriter = { fetchDocument: async () => blankDoc(), batchUpdate: async () => ({}) };
  const img: Prose = { kind: "prose", id: "i", tag: "img", image: { driveFileId: "f", alt: "" } };
  await assert.rejects(
    commitOpsLive(google, "t", "d", blankDoc(), [{ op: "insertProse", sectionId: "s_start", index: 0, node: img }]),
    /APP_URL is not set/,
  );
});

test("foldInserts writes typing into a new paragraph into the insert", () => {
  const ops: Op[] = [
    { op: "insertProse", sectionId: "s_start", index: 0, node: prose("n", "") },
    { op: "replaceText", nodeId: "n", text: "a" },
    { op: "replaceText", nodeId: "n", text: "ab" },
    { op: "setTag", nodeId: "n", tag: "h2" },
    { op: "replaceText", nodeId: "other", text: "keep" },
  ];
  const folded = foldInserts(ops);
  assert.equal(folded.length, 2);
  assert.deepEqual((folded[0] as { node: Prose }).node, { kind: "prose", id: "n", tag: "h2", text: "ab" });
  assert.deepEqual(ops[0], { op: "insertProse", sectionId: "s_start", index: 0, node: prose("n", "") });
});

function columns(): Block {
  return {
    kind: "block",
    id: "b",
    name: "columns",
    options: ["contained"],
    rows: [
      [
        { id: "c1", children: [prose("p1", "Left")] },
        { id: "c2", children: [prose("p2", "Right", "h3"), prose("p3", "more")] },
      ],
    ],
  };
}

test("insertBlock makes a 2 x 2 table where the next paragraph is", () => {
  const { requests, from } = insertBlockTable(blankDoc(), { op: "insertBlock", sectionId: "s_start", index: 0, block: columns() });
  assert.equal(from, 1);
  assert.deepEqual(requests, [{ insertTable: { rows: 2, columns: 2, location: { index: 1 } } }]);
});

test("fillBlockTable writes cells from the highest index down, names every node and merges the header", () => {
  // The Doc after step one: the table starts at 2, the label cell at 5, then the two body cells.
  const table: DocsStructuralElement = {
    startIndex: 2,
    endIndex: 14,
    table: {
      rows: [
        { tableCells: [{ content: [para(5, "")] }, { content: [para(7, "")] }] },
        { tableCells: [{ content: [para(10, "")] }, { content: [para(12, "")] }] },
      ],
    },
  };
  const requests = fillBlockTable(table, columns()) as { insertText?: { location: { index: number }; text: string }; createNamedRange?: { name: string; range: object } }[];
  const inserts = requests.filter((r) => r.insertText).map((r) => [r.insertText!.location.index, r.insertText!.text]);
  assert.deepEqual(inserts, [
    [12, "Right\nmore"],
    [10, "Left"],
    [5, "columns (contained)"],
  ]);
  const names = requests.filter((r) => r.createNamedRange).map((r) => [r.createNamedRange!.name, r.createNamedRange!.range]);
  assert.deepEqual(names, [
    ["pg/node/b", { startIndex: 2, endIndex: 14 }],
    ["pg/node/p2", { startIndex: 12, endIndex: 18 }],
    ["pg/node/p3", { startIndex: 18, endIndex: 23 }],
    ["pg/node/p1", { startIndex: 10, endIndex: 15 }],
  ]);
  assert.deepEqual(requests[requests.length - 1], {
    mergeTableCells: {
      tableRange: {
        tableCellLocation: { tableStartLocation: { index: 2 }, rowIndex: 0, columnIndex: 0 },
        rowSpan: 1,
        columnSpan: 2,
      },
    },
  });
});

test("findInsertedTable returns the first table at or after the insertion point", () => {
  assert.equal(findInsertedTable(docWithTable(), 7).startIndex, 7);
  assert.throws(() => findInsertedTable(blankDoc(), 1), /could not find the table/);
});

test("commitOpsLive refetches between inserts so the second lands on real indexes", async () => {
  const calls: string[] = [];
  let doc = blankDoc();
  const google: DocsWriter = {
    fetchDocument: async () => {
      calls.push("fetch");
      return doc;
    },
    batchUpdate: async (_t, _f, requests) => {
      calls.push(`write:${Object.keys(requests[0])[0]}`);
      // Pretend Google applied it: the new paragraph shifts the empty one down.
      doc = { ...doc, body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "A"), para(3, "")] }, namedRanges: { "pg/node/a": { name: "pg/node/a", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 3 }] }] } } };
      return {};
    },
  };
  await commitOpsLive(google, "t", "d", blankDoc(), [
    { op: "insertProse", sectionId: "s_start", index: 0, node: prose("a", "A") },
    { op: "insertProse", sectionId: "s_start", index: 1, node: prose("b", "B") },
  ]);
  assert.deepEqual(calls, ["write:insertText", "fetch", "write:insertText"]);
});

/** A Doc with a heading, a paragraph and a bulleted item, all named. */
function editDoc(): DocsDocument {
  return {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "Title"),
        para(7, "Body"),
        para(12, "Item", { bullet: { listId: "kix.ul" } }),
        para(17, ""),
      ],
    },
    namedRanges: {
      "pg/node/h": { name: "pg/node/h", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] },
      "pg/node/p": { name: "pg/node/p", namedRanges: [{ ranges: [{ startIndex: 7, endIndex: 12 }] }] },
      "pg/node/l": { name: "pg/node/l", namedRanges: [{ ranges: [{ startIndex: 12, endIndex: 17 }] }] },
    },
  };
}

test("removeNode deletes the paragraph including its newline", () => {
  assert.deepEqual(removeRequests(editDoc(), "p"), [{ deleteContentRange: { range: { startIndex: 7, endIndex: 12 } } }]);
});

test("removeNode keeps the body's last newline", () => {
  const doc = editDoc();
  doc.body!.content!.pop();
  assert.deepEqual(removeRequests(doc, "l"), [{ deleteContentRange: { range: { startIndex: 12, endIndex: 16 } } }]);
});

test("removeNode keeps a cell's last newline when the only paragraph leaves", () => {
  const doc: DocsDocument = {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        {
          startIndex: 1,
          endIndex: 19,
          table: {
            rows: [
              { tableCells: [{ content: [para(3, "columns")] }] },
              { tableCells: [{ content: [para(13, "Only")] }] },
            ],
          },
        },
        para(19, ""),
      ],
    },
    namedRanges: {
      "pg/node/b": { name: "pg/node/b", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 19 }] }] },
      "pg/node/only": { name: "pg/node/only", namedRanges: [{ ranges: [{ startIndex: 13, endIndex: 18 }] }] },
    },
  };
  assert.deepEqual(removeRequests(doc, "only"), [{ deleteContentRange: { range: { startIndex: 13, endIndex: 17 } } }]);
});

test("moveNode into a missing cell refuses before any write", async () => {
  const writes: unknown[] = [];
  const google: DocsWriter = { fetchDocument: async () => editDoc(), batchUpdate: async (_t, _f, r) => writes.push(r) };
  await assert.rejects(
    commitOpsLive(google, "t", "d", editDoc(), [{ op: "moveNode", nodeId: "p", toBlockId: "missing", row: 0, col: 0, index: 0 }]),
    /Missing named range/,
  );
  assert.equal(writes.length, 0);
});

test("setTag restyles a paragraph and lifts a list item out of its list", () => {
  assert.deepEqual(setTagRequests(editDoc(), "p", "h2"), [
    {
      updateParagraphStyle: {
        range: { startIndex: 7, endIndex: 12 },
        paragraphStyle: { namedStyleType: "HEADING_2" },
        fields: "namedStyleType",
      },
    },
  ]);
  const toP = setTagRequests(editDoc(), "l", "p");
  assert.deepEqual(toP[0], { deleteParagraphBullets: { range: { startIndex: 12, endIndex: 17 } } });
  const toList = setTagRequests(editDoc(), "p", "ol") as { createParagraphBullets?: { bulletPreset: string } }[];
  assert.equal(toList[1].createParagraphBullets?.bulletPreset, "NUMBERED_DECIMAL_ALPHA_ROMAN");
});

test("setBlockOptions rewrites the label cell", () => {
  const doc: DocsDocument = {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        { startIndex: 1, endIndex: 40, table: { rows: [{ tableCells: [{ content: [para(4, "columns (contained)")] }] }] } },
        para(40, ""),
      ],
    },
    namedRanges: { "pg/node/t": { name: "pg/node/t", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 40 }] }] } },
  };
  assert.deepEqual(setBlockOptionsRequests(doc, "t", ["highlight"]), [
    { deleteContentRange: { range: { startIndex: 4, endIndex: 23 } } },
    { insertText: { text: "columns (highlight)", location: { index: 4 } } },
  ]);
});

test("foldInserts drops a node inserted and removed in the same commit", () => {
  const folded = foldInserts([
    { op: "insertProse", sectionId: "s_start", index: 0, node: prose("n", "x") },
    { op: "removeNode", nodeId: "n" },
  ]);
  assert.deepEqual(folded, []);
});

test("foldInserts writes a cell insert and a later image pick into one insert", () => {
  const folded = foldInserts([
    { op: "insertCellProse", blockId: "b", row: 0, col: 0, index: 1, node: { kind: "prose", id: "pic", tag: "img", image: { driveFileId: "", alt: "" } } },
    { op: "setImage", nodeId: "pic", driveFileId: "m_abcd1234", alt: "Side" },
  ]);
  assert.equal(folded.length, 1);
  assert.deepEqual((folded[0] as { node: Prose }).node.image, { driveFileId: "m_abcd1234", alt: "Side" });
});

test("foldInserts puts a cell insert into a block inserted in the same commit", () => {
  const block = columns();
  const folded = foldInserts([
    { op: "insertBlock", sectionId: "s_start", index: 0, block },
    { op: "insertCellProse", blockId: "b", row: 0, col: 0, index: 1, node: prose("extra", "More") },
    { op: "replaceText", nodeId: "extra", text: "More text" },
  ]);
  assert.equal(folded.length, 1);
  assert.deepEqual(
    (folded[0] as { block: Block }).block.rows[0]![0]!.children.map((child) => child.text),
    ["Left", "More text"],
  );
});

test("moveNode takes the paragraph out and writes it back at the new index", async () => {
  let doc = editDoc();
  const writes: string[] = [];
  const google: DocsWriter = {
    fetchDocument: async () => doc,
    batchUpdate: async (_t, _f, requests) => {
      writes.push(Object.keys(requests[0])[0]);
      if ("deleteContentRange" in requests[0]) {
        // After the delete: Title, Item, empty.
        doc = {
          body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "Title"), para(7, "Item", { bullet: { listId: "kix.ul" } }), para(12, "")] },
          namedRanges: {
            "pg/node/h": { name: "pg/node/h", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] },
            "pg/node/l": { name: "pg/node/l", namedRanges: [{ ranges: [{ startIndex: 7, endIndex: 12 }] }] },
          },
        };
      }
      return {};
    },
  };
  await commitOpsLive(google, "t", "d", editDoc(), [{ op: "moveNode", nodeId: "p", toSectionId: "s_start", index: 2 }]);
  assert.deepEqual(writes, ["deleteContentRange", "insertText"]);
});

function imageDoc(objectId: string, contentUri?: string): DocsDocument {
  const doc: DocsDocument = {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        { startIndex: 1, endIndex: 3, paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: objectId } }, { textRun: { content: "\n" } }] } },
        para(3, "After"),
      ],
    },
    namedRanges: {
      "pg/node/i": { name: "pg/node/i", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 3 }] }] },
      "pg/node/a": { name: "pg/node/a", namedRanges: [{ ranges: [{ startIndex: 3, endIndex: 9 }] }] },
    },
  };
  if (contentUri) {
    doc.inlineObjects = {
      [objectId]: {
        objectId,
        inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri } } },
      },
    };
  }
  return doc;
}

test("moveNode refuses before removing a Doc picture that has no contentUri to reinsert", async () => {
  const doc = imageDoc("kix.img");
  const writes: unknown[] = [];
  const google: DocsWriter = { fetchDocument: async () => doc, batchUpdate: async (_t, _f, r) => writes.push(r) };
  await assert.rejects(
    commitOpsLive(google, "t", "d", doc, [{ op: "moveNode", nodeId: "i", toSectionId: "s_start", index: 2 }], {
      mediaBase: "https://pagefirst.io",
    }),
    /only insert images uploaded in Pagefirst/,
  );
  assert.equal(writes.length, 0);
});

test("moveNode reinserts a Doc picture from its contentUri at the new index", async () => {
  let doc = imageDoc("kix.img", "https://docs.googleusercontent.com/img/kix.img");
  const writes: object[][] = [];
  const google: DocsWriter = {
    fetchDocument: async () => doc,
    batchUpdate: async (_t, _f, requests) => {
      writes.push(requests);
      if ("deleteContentRange" in requests[0]) {
        doc = {
          body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "After")] },
          namedRanges: { "pg/node/a": { name: "pg/node/a", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] } },
        };
      }
      return {};
    },
  };
  await commitOpsLive(google, "t", "d", imageDoc("kix.img", "https://docs.googleusercontent.com/img/kix.img"), [
    { op: "moveNode", nodeId: "i", toSectionId: "s_start", index: 1 },
  ]);
  assert.equal(Object.keys(writes[0]![0])[0], "deleteContentRange");
  const insert = writes[1]!;
  assert.deepEqual(insert.find((r) => "insertInlineImage" in r), {
    insertInlineImage: { uri: "https://docs.googleusercontent.com/img/kix.img", location: { index: 7 } },
  });
});

test("moveNode reinserts an uploaded picture via APP_URL when the node still carries an m_* id", async () => {
  let doc = imageDoc("m_abcd1234");
  const writes: object[][] = [];
  const google: DocsWriter = {
    fetchDocument: async () => doc,
    batchUpdate: async (_t, _f, requests) => {
      writes.push(requests);
      if ("deleteContentRange" in requests[0]) {
        doc = {
          body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "After")] },
          namedRanges: { "pg/node/a": { name: "pg/node/a", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] } },
        };
      }
      return {};
    },
  };
  await commitOpsLive(
    google,
    "t",
    "d",
    imageDoc("m_abcd1234"),
    [{ op: "moveNode", nodeId: "i", toSectionId: "s_start", index: 1 }],
    { mediaBase: "https://pagefirst.io" },
  );
  assert.deepEqual(writes[1]!.find((r) => "insertInlineImage" in r), {
    insertInlineImage: { uri: "https://pagefirst.io/api/media/m_abcd1234", location: { index: 7 } },
  });
});

test("fillBlockTable applies a cell paragraph's bold and links on the cell's real indexes", () => {
  const block = columns();
  block.rows[0][0].children[0].marks = [{ type: "bold", start: 0, end: 4 }];
  const table: DocsStructuralElement = {
    startIndex: 2,
    endIndex: 14,
    table: {
      rows: [
        { tableCells: [{ content: [para(5, "")] }, { content: [para(7, "")] }] },
        { tableCells: [{ content: [para(10, "")] }, { content: [para(12, "")] }] },
      ],
    },
  };
  const requests = fillBlockTable(table, block) as { updateTextStyle?: { range: object; textStyle: object } }[];
  const styled = requests.filter((r) => r.updateTextStyle).map((r) => r.updateTextStyle);
  assert.deepEqual(styled[styled.length - 1], {
    range: { startIndex: 10, endIndex: 14 },
    textStyle: { bold: true },
    fields: "bold",
  });
});

test("typing formatted text into a block inserted in the same commit is folded into the insert", () => {
  const block = columns();
  const folded = foldInserts([
    { op: "insertBlock", sectionId: "s_start", index: 0, block },
    { op: "replaceText", nodeId: "p1", text: "Left", marks: [{ type: "bold", start: 0, end: 4 }] },
  ]);
  assert.equal(folded.length, 1);
  assert.deepEqual((folded[0] as { block: Block }).block.rows[0][0].children[0].marks, [{ type: "bold", start: 0, end: 4 }]);
});

/** Three sections: A, then --- B, then --- C. */
function sectionsDoc(): DocsDocument {
  return {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "A"),
        para(3, "---"),
        para(7, "B"),
        para(9, "---"),
        para(13, "C"),
      ],
    },
    namedRanges: {
      "pg/section/s2": { name: "pg/section/s2", namedRanges: [{ ranges: [{ startIndex: 3, endIndex: 7 }] }] },
      "pg/section/s3": { name: "pg/section/s3", namedRanges: [{ ranges: [{ startIndex: 9, endIndex: 13 }] }] },
    },
  };
}

test("insertSection puts a named --- paragraph in front of the break it displaces", () => {
  const requests = insertSectionRequests(sectionsDoc(), { op: "insertSection", index: 1, id: "new" });
  assert.deepEqual(requests[0], { insertText: { text: "---\n", location: { index: 3 } } });
  assert.deepEqual(requests[requests.length - 1], {
    createNamedRange: { name: "pg/section/new", range: { startIndex: 3, endIndex: 7 } },
  });
});

test("insertSection past the last section appends at the end of the Doc", () => {
  const requests = insertSectionRequests(sectionsDoc(), { op: "insertSection", index: 3, id: "new" });
  assert.deepEqual(requests[0], { insertText: { text: "\n---", location: { index: 14 } } });
  assert.deepEqual(requests[requests.length - 1], {
    createNamedRange: { name: "pg/section/new", range: { startIndex: 15, endIndex: 19 } },
  });
});

test("insertSection before the first section is refused", () => {
  assert.throws(() => insertSectionRequests(sectionsDoc(), { op: "insertSection", index: 0 }), /before the first/);
});

test("removeNode on a section deletes from its break to the next break", () => {
  assert.deepEqual(removeRequests(sectionsDoc(), "s2"), [{ deleteContentRange: { range: { startIndex: 3, endIndex: 9 } } }]);
});

test("removeNode on the last section keeps the body's last newline, and the first section cannot go", () => {
  assert.deepEqual(removeRequests(sectionsDoc(), "s3"), [{ deleteContentRange: { range: { startIndex: 9, endIndex: 14 } } }]);
  assert.throws(() => removeRequests(sectionsDoc(), "s_start"), /first section/);
});

test("an uploaded image is inserted by URL into an empty paragraph and named over both indexes", () => {
  const img: Prose = { kind: "prose", id: "i", tag: "img", image: { driveFileId: "m_abcd1234", alt: "Studio" } };
  const requests = insertProseRequests(blankDoc(), { op: "insertProse", sectionId: "s_start", index: 0, node: img }, { mediaBase: "https://pagefirst.io/" });
  assert.deepEqual(requests[0], { insertText: { text: "\n", location: { index: 1 } } });
  assert.deepEqual(requests.find((r) => "insertInlineImage" in r), {
    insertInlineImage: { uri: "https://pagefirst.io/api/media/m_abcd1234", location: { index: 1 } },
  });
  assert.deepEqual(requests[requests.length - 1], { createNamedRange: { name: "pg/node/i", range: { startIndex: 1, endIndex: 3 } } });
});

test("images need APP_URL and an uploaded image id", async () => {
  const google: DocsWriter = { fetchDocument: async () => blankDoc(), batchUpdate: async () => ({}) };
  const img = (id: string): Prose => ({ kind: "prose", id: "i", tag: "img", image: { driveFileId: id, alt: "" } });
  const insert = (node: Prose): Op => ({ op: "insertProse", sectionId: "s_start", index: 0, node });
  await assert.rejects(commitOpsLive(google, "t", "d", blankDoc(), [insert(img("m_abcd1234"))]), /APP_URL is not set/);
  await assert.rejects(
    commitOpsLive(google, "t", "d", blankDoc(), [insert(img("kix.123"))], { mediaBase: "https://pagefirst.io" }),
    /only insert images uploaded in Pagefirst/,
  );
});

test("setImage swaps the picture, and an alt-only change writes nothing", async () => {
  const withImage = (): DocsDocument => ({
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        { startIndex: 1, endIndex: 3, paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: "kix.old" } }, { textRun: { content: "\n" } }] } },
        para(3, ""),
      ],
    },
    namedRanges: { "pg/node/i": { name: "pg/node/i", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 3 }] }] } },
  });
  const writes: string[] = [];
  let doc = withImage();
  const google: DocsWriter = {
    fetchDocument: async () => doc,
    batchUpdate: async (_t, _f, requests) => {
      writes.push(Object.keys(requests[0])[0]);
      if ("deleteContentRange" in requests[0]) doc = blankDoc();
      return {};
    },
  };
  const options = { mediaBase: "https://pagefirst.io" };
  await commitOpsLive(google, "t", "d", withImage(), [{ op: "setImage", nodeId: "i", driveFileId: "kix.old", alt: "new alt" }], options);
  assert.deepEqual(writes, []);
  await commitOpsLive(google, "t", "d", withImage(), [{ op: "setImage", nodeId: "i", driveFileId: "m_zzzz9999", alt: "" }], options);
  assert.deepEqual(writes, ["deleteContentRange", "insertText"]);
});

const BLOCK_NAMES = ["hero", "columns", "cards"] as const;

function imageBlock(name: string, driveFileId: string): Block {
  return {
    kind: "block",
    id: "b",
    name,
    options: [],
    rows: [
      [
        { id: "c1", children: [prose("t1", "Left"), { kind: "prose", id: "i1", tag: "img", image: { driveFileId, alt: "Studio" } }] },
        { id: "c2", children: [{ kind: "prose", id: "i2", tag: "img", image: { driveFileId, alt: "" } }] },
      ],
    ],
  };
}

test("fillBlockTable inserts a cell's pictures from the last, then names each one over its paragraph", () => {
  const table: DocsStructuralElement = {
    startIndex: 2,
    endIndex: 14,
    table: {
      rows: [
        { tableCells: [{ content: [para(5, "")] }, { content: [para(7, "")] }] },
        { tableCells: [{ content: [para(10, "")] }, { content: [para(12, "")] }] },
      ],
    },
  };
  const block = imageBlock("columns", "m_abcd1234");
  block.rows[0][0].children.push({ kind: "prose", id: "i3", tag: "img", image: { driveFileId: "m_wxyz9876", alt: "" } });
  const requests = fillBlockTable(table, block, {
    mediaBase: "https://pagefirst.io",
    mediaQuery: (id) => `?t=tok-${id}`,
  }) as Record<string, { uri?: string; location?: { index: number }; name?: string; range?: { startIndex: number; endIndex: number } }>[];
  // Cell 2 (index 12) is written before cell 1 (index 10), and within cell 1 the later picture goes first.
  const inserts = requests.filter((r) => r.insertInlineImage).map((r) => [r.insertInlineImage.uri, r.insertInlineImage.location!.index]);
  assert.deepEqual(inserts, [
    ["https://pagefirst.io/api/media/m_abcd1234?t=tok-m_abcd1234", 12],
    ["https://pagefirst.io/api/media/m_wxyz9876?t=tok-m_wxyz9876", 16],
    ["https://pagefirst.io/api/media/m_abcd1234?t=tok-m_abcd1234", 15],
  ]);
  const named = requests.filter((r) => r.createNamedRange && String(r.createNamedRange.name).startsWith("pg/node/i")).map((r) => [r.createNamedRange.name, r.createNamedRange.range!.startIndex, r.createNamedRange.range!.endIndex]);
  assert.deepEqual(named, [
    ["pg/node/i2", 12, 14],
    ["pg/node/i1", 15, 17],
    ["pg/node/i3", 17, 19],
  ]);
});

for (const name of BLOCK_NAMES) {
  test(`insertBlock puts a picture inside a ${name} block, fetched with the signed token`, async () => {
    let doc = blankDoc();
    const writes: Record<string, unknown>[][] = [];
    const shared: string[] = [];
    const google: DocsWriter = {
      fetchDocument: async () => doc,
      batchUpdate: async (_t, _f, requests) => {
        writes.push(requests as Record<string, unknown>[]);
        if ("insertTable" in requests[0]) {
          doc = {
            body: {
              content: [
                { startIndex: 0, endIndex: 1 },
                {
                  startIndex: 1,
                  endIndex: 13,
                  table: {
                    rows: [
                      { tableCells: [{ content: [para(4, "")] }, { content: [para(6, "")] }] },
                      { tableCells: [{ content: [para(9, "")] }, { content: [para(11, "")] }] },
                    ],
                  },
                },
                para(13, ""),
              ],
            },
          };
        }
        return {};
      },
    };
    await commitOpsLive(
      google,
      "t",
      "d",
      blankDoc(),
      [{ op: "insertBlock", sectionId: "s_start", index: 0, block: imageBlock(name, "m_abcd1234") }],
      {
        mediaBase: "https://pagefirst.io",
        mediaQuery: (id) => `?t=${id}`,
        withTempShare: async (id, run) => {
          shared.push(id);
          return run();
        },
      },
    );
    const uris = writes[1]!.filter((r) => r.insertInlineImage).map((r) => (r.insertInlineImage as { uri: string }).uri);
    assert.deepEqual(uris, ["https://pagefirst.io/api/media/m_abcd1234?t=m_abcd1234", "https://pagefirst.io/api/media/m_abcd1234?t=m_abcd1234"]);
    assert.equal(shared.length, 2);
    assert.ok(writes[1]!.some((r) => "createNamedRange" in r && (r.createNamedRange as { name: string }).name === "pg/node/i1"));
  });

  test(`insertBlock refuses a ${name} picture Google cannot fetch before writing anything`, async () => {
    const writes: unknown[] = [];
    const google: DocsWriter = { fetchDocument: async () => blankDoc(), batchUpdate: async (_t, _f, r) => writes.push(r) };
    await assert.rejects(
      commitOpsLive(google, "t", "d", blankDoc(), [{ op: "insertBlock", sectionId: "s_start", index: 0, block: imageBlock(name, "kix.123") }], {
        mediaBase: "https://pagefirst.io",
      }),
      /only insert images uploaded in Pagefirst/,
    );
    assert.equal(writes.length, 0);
  });

  test(`setImage replaces the picture inside a ${name} block, keeping its name and alt`, async () => {
    const withBlock = (): DocsDocument => ({
      body: {
        content: [
          { startIndex: 0, endIndex: 1 },
          {
            startIndex: 1,
            endIndex: 40,
            table: {
              rows: [
                { tableCells: [{ content: [para(3, name)] }] },
                {
                  tableCells: [
                    {
                      content: [
                        {
                          startIndex: 20,
                          endIndex: 22,
                          paragraph: { elements: [{ inlineObjectElement: { inlineObjectId: "kix.old" } }, { textRun: { content: "\n" } }] },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
          para(40, ""),
        ],
      },
      namedRanges: {
        "pg/node/b": { name: "pg/node/b", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 40 }] }] },
        "pg/node/i": { name: "pg/node/i", namedRanges: [{ ranges: [{ startIndex: 20, endIndex: 22 }] }] },
      },
    });
    const writes: Record<string, unknown>[][] = [];
    const google: DocsWriter = { fetchDocument: async () => withBlock(), batchUpdate: async (_t, _f, r) => writes.push(r as Record<string, unknown>[]) };
    const options = { mediaBase: "https://pagefirst.io", mediaQuery: (id: string) => `?t=${id}` };
    await commitOpsLive(google, "t", "d", withBlock(), [{ op: "setImage", nodeId: "i", driveFileId: "m_zzzz9999", alt: "New" }], options);
    assert.deepEqual(writes, [
      [
        { deleteContentRange: { range: { startIndex: 20, endIndex: 21 } } },
        { insertInlineImage: { uri: "https://pagefirst.io/api/media/m_zzzz9999?t=m_zzzz9999", location: { index: 20 } } },
        { createNamedRange: { name: "pg/node/i", range: { startIndex: 20, endIndex: 22 } } },
      ],
    ]);
    // An unfetchable replacement is refused before the old picture is deleted.
    writes.length = 0;
    await assert.rejects(
      commitOpsLive(google, "t", "d", withBlock(), [{ op: "setImage", nodeId: "i", driveFileId: "kix.new", alt: "" }], options),
      /only insert images uploaded in Pagefirst/,
    );
    assert.equal(writes.length, 0);
  });
}

test("commitOpsLive adopts an unadopted Doc with deterministic ids so first commit succeeds (#451)", async () => {
  const { parseDocument } = await import("@/lib/page/parse");
  const unadopted = (): DocsDocument => ({
    documentId: "d",
    revisionId: "r1",
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "Title", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
        para(7, "Body"),
        para(12, ""),
      ],
    },
  });

  // Editor parses one fetch of the unadopted Doc.
  const editorPage = parseDocument(unadopted());
  const titleId = editorPage.sections[0]!.children[0]!.id;
  const bodyId = editorPage.sections[0]!.children[1]!.id;

  // Live commit receives a freshly fetched clone (no WeakMap cache hit) and adopts up front.
  const doc = unadopted();
  const writes: Record<string, unknown>[][] = [];
  const google: DocsWriter = {
    fetchDocument: async () => structuredClone(doc),
    batchUpdate: async (_t, _f, requests) => {
      const batch = requests as Record<string, unknown>[];
      writes.push(batch);
      for (const req of batch) {
        const created = req.createNamedRange as { name: string; range: { startIndex: number; endIndex: number } } | undefined;
        if (created) {
          doc.namedRanges = {
            ...doc.namedRanges,
            [created.name]: { name: created.name, namedRanges: [{ ranges: [created.range] }] },
          };
        }
      }
      return {};
    },
  };

  await commitOpsLive(google, "t", "d", unadopted(), [
    { op: "replaceText", nodeId: bodyId, text: "Updated body" },
  ]);

  assert.equal(writes.length, 2);
  const adoptedNames = writes[0]!.map((req) => (req.createNamedRange as { name: string }).name);
  assert.deepEqual(adoptedNames, [`pg/node/${titleId}`, `pg/node/${bodyId}`]);
  assert.ok(writes[1]!.some((req) => "insertText" in req && (req.insertText as { text: string }).text === "Updated body"));
});

test("commitOpsLive adopts upfront before an insert shifts indexes on an unadopted Doc (#451)", async () => {
  const { parseDocument } = await import("@/lib/page/parse");
  const unadopted = (): DocsDocument => ({
    documentId: "d",
    revisionId: "r1",
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "Title", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
        para(7, "Body"),
        para(12, ""),
      ],
    },
  });

  const editorPage = parseDocument(unadopted());
  const titleId = editorPage.sections[0]!.children[0]!.id;
  const bodyId = editorPage.sections[0]!.children[1]!.id;

  let doc = unadopted();
  const order: string[] = [];
  const google: DocsWriter = {
    fetchDocument: async () => structuredClone(doc),
    batchUpdate: async (_t, _f, requests) => {
      const batch = requests as Record<string, unknown>[];
      const firstKey = Object.keys(batch[0]!)[0]!;
      order.push(firstKey);
      if (firstKey === "createNamedRange") {
        for (const req of batch) {
          const created = req.createNamedRange as { name: string; range: { startIndex: number; endIndex: number } } | undefined;
          if (created) {
            doc.namedRanges = {
              ...doc.namedRanges,
              [created.name]: { name: created.name, namedRanges: [{ ranges: [created.range] }] },
            };
          }
        }
      } else if (firstKey === "insertText") {
        // Simulate Google shifting existing paragraphs and their named ranges down by 6 ("Intro\n").
        doc = {
          documentId: "d",
          revisionId: "r3",
          body: {
            content: [
              { startIndex: 0, endIndex: 1 },
              para(1, "Intro"),
              para(7, "Title", { paragraphStyle: { namedStyleType: "HEADING_1" } }),
              para(13, "Body"),
              para(18, ""),
            ],
          },
          namedRanges: {
            "pg/node/intro": { name: "pg/node/intro", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 7 }] }] },
            [`pg/node/${titleId}`]: { name: `pg/node/${titleId}`, namedRanges: [{ ranges: [{ startIndex: 7, endIndex: 13 }] }] },
            [`pg/node/${bodyId}`]: { name: `pg/node/${bodyId}`, namedRanges: [{ ranges: [{ startIndex: 13, endIndex: 18 }] }] },
          },
        };
      }
      return {};
    },
  };

  await commitOpsLive(google, "t", "d", unadopted(), [
    { op: "insertProse", sectionId: "s_start", index: 0, node: prose("intro", "Intro") },
    { op: "replaceText", nodeId: bodyId, text: "Updated" },
  ]);

  // Adoption ran first, before insertProse shifted the body paragraph's index.
  assert.deepEqual(order, ["createNamedRange", "insertText", "deleteContentRange"]);
});

