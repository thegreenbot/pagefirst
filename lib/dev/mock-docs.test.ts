import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { parseDocument } from "@/lib/page/parse";
import { commit, createPage, getPage } from "@/lib/service";
import type { ServiceContext } from "@/lib/service";
import type { Block, Node, Op, Page, Prose } from "@/lib/page/types";
import { MockDocs } from "./mock-docs";
import { googleSource } from "@/lib/testing/source";

const prose = (id: string, text: string, tag: Prose["tag"] = "p", extra: Partial<Prose> = {}): Prose => ({ kind: "prose", id, tag, text, ...extra });

describe("mock Google Docs", () => {
  const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  let mock: MockDocs;
  let ctx: ServiceContext;

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    mock = new MockDocs({ now: () => new Date("2026-12-02T12:00:00Z") });
    ctx = { actor: { sub: "dev", client: "ui" }, source: googleSource("token", mock.client()), requestId: "r" };
  });
  afterEach(() => {
    for (const [key, value] of [["GOOGLE_CLIENT_ID", saved.id], ["GOOGLE_CLIENT_SECRET", saved.secret]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const flat = (page: Page): Node[] => page.sections.flatMap((s) => s.children);
  const texts = (page: Page) => flat(page).map((n) => (n.kind === "prose" ? `${n.tag}:${n.text ?? (n.items ?? []).join("|")}` : `block:${n.name}`));

  /** Runs ops through the real live commit and returns the page parsed back from the mock. */
  async function run(page: Page, ops: Op[]): Promise<Page> {
    const result = await commit(ctx, page.fileId, page.revisionId, ops);
    assert.ok(result.ok, JSON.stringify(result));
    return result.page;
  }

  async function blank(): Promise<Page> {
    const created = await createPage(ctx, "Hello");
    assert.equal(created.sample, false);
    return created.page;
  }

  test("a new Doc parses to an empty page, and revisions advance on each write", async () => {
    const page = await blank();
    assert.deepEqual(flat(page), []);
    assert.equal(page.revisionId, "mock-rev-1");
    const next = await run(page, [{ op: "insertProse", sectionId: page.sections[0]!.id, index: 0, node: prose("n1", "Hi", "h1") }]);
    assert.notEqual(next.revisionId, page.revisionId);
  });

  test("live commit round-trips headings, paragraphs, marks, lists and blocks", async () => {
    let page = await blank();
    const section = page.sections[0]!.id;
    page = await run(page, [
      { op: "insertProse", sectionId: section, index: 0, node: prose("a", "Title", "h1") },
      { op: "insertProse", sectionId: section, index: 1, node: prose("b", "Hello world", "p", { marks: [{ type: "bold", start: 0, end: 5 }, { type: "link", start: 6, end: 11, href: "https://example.com" }] }) },
      { op: "insertProse", sectionId: section, index: 2, node: { kind: "prose", id: "c", tag: "ul", items: ["one", "two"] } },
    ]);
    assert.deepEqual(texts(page), ["h1:Title", "p:Hello world", "ul:one|two"]);
    const hello = flat(page)[1] as Prose;
    assert.deepEqual(hello.marks, [{ type: "bold", start: 0, end: 5 }, { type: "link", start: 6, end: 11, href: "https://example.com" }]);

    const block: Block = {
      kind: "block",
      id: "blk",
      name: "columns",
      options: ["contained"],
      rows: [[{ id: "c1", children: [prose("x1", "Left")] }, { id: "c2", children: [prose("x2", "Right")] }]],
    };
    page = await run(page, [{ op: "insertBlock", sectionId: section, index: 3, block }]);
    const inserted = flat(page).find((n): n is Block => n.kind === "block");
    assert.ok(inserted);
    assert.equal(inserted.name, "columns");
    assert.deepEqual(inserted.options, ["contained"]);
    assert.deepEqual(inserted.rows[0]!.map((cell) => cell.children.map((c) => c.text)), [["Left"], ["Right"]]);

    page = await run(page, [
      { op: "insertCellProse", blockId: "blk", row: 0, col: 0, index: 1, node: prose("x3", "Under left") },
      { op: "insertCellProse", blockId: "blk", row: 0, col: 1, index: 0, node: { kind: "prose", id: "x4", tag: "h3", text: "Right heading" } },
    ]);
    const withCell = flat(page).find((n): n is Block => n.kind === "block");
    assert.deepEqual(withCell!.rows[0]!.map((cell) => cell.children.map((c) => `${c.tag}:${c.text}`)), [
      ["p:Left", "p:Under left"],
      ["h3:Right heading", "p:Right"],
    ]);
  });

  test("insertCellProse fills an empty cell and can add a list beside existing text", async () => {
    let page = await blank();
    const section = page.sections[0]!.id;
    const block: Block = {
      kind: "block",
      id: "blk",
      name: "columns",
      options: [],
      rows: [[{ id: "c1", children: [] }, { id: "c2", children: [prose("keep", "Keep")] }]],
    };
    page = await run(page, [{ op: "insertBlock", sectionId: section, index: 0, block }]);
    const inserted = flat(page).find((n): n is Block => n.kind === "block")!;
    assert.deepEqual(inserted.rows[0]![0]!.children, []);
    page = await run(page, [
      { op: "insertCellProse", blockId: inserted.id, row: 0, col: 0, index: 0, node: prose("filled", "Filled") },
      { op: "insertCellProse", blockId: inserted.id, row: 0, col: 1, index: 1, node: { kind: "prose", id: "lst", tag: "ul", items: ["one", "two"] } },
    ]);
    const next = flat(page).find((n): n is Block => n.kind === "block")!;
    assert.deepEqual(next.rows[0]![0]!.children.map((c) => c.text), ["Filled"]);
    assert.equal(next.rows[0]![1]!.children[0]!.text, "Keep");
    assert.deepEqual(next.rows[0]![1]!.children[1]!.items, ["one", "two"]);
    // Existing cell text kept its id after the append widened the table.
    assert.equal(next.rows[0]![1]!.children[0]!.id, "keep");
  });

  test("moveNode reparents prose into a cell and back, keeping marks, lists and last-child cleanup", async () => {
    let page = await blank();
    const section = page.sections[0]!.id;
    const block: Block = {
      kind: "block",
      id: "blk",
      name: "columns",
      options: [],
      rows: [[{ id: "c1", children: [prose("x1", "Left")] }, { id: "c2", children: [prose("x2", "Right")] }]],
    };
    page = await run(page, [
      { op: "insertProse", sectionId: section, index: 0, node: prose("marked", "Hello world", "p", { marks: [{ type: "bold", start: 0, end: 5 }, { type: "italic", start: 6, end: 11 }] }) },
      { op: "insertProse", sectionId: section, index: 1, node: { kind: "prose", id: "list", tag: "ul", items: ["one", "two"] } },
      { op: "insertBlock", sectionId: section, index: 2, block },
    ]);
    const columns = flat(page).find((n): n is Block => n.kind === "block")!;
    page = await run(page, [{ op: "moveNode", nodeId: "marked", toBlockId: columns.id, row: 0, col: 0, index: 1 }]);
    const left = (flat(page).find((n): n is Block => n.kind === "block")!).rows[0]![0]!.children;
    assert.deepEqual(left.map((c) => c.text), ["Left", "Hello world"]);
    assert.deepEqual(left[1]!.marks, [{ type: "bold", start: 0, end: 5 }, { type: "italic", start: 6, end: 11 }]);

    page = await run(page, [{ op: "moveNode", nodeId: "list", toBlockId: columns.id, row: 0, col: 1, index: 1 }]);
    const right = (flat(page).find((n): n is Block => n.kind === "block")!).rows[0]![1]!.children;
    assert.equal(right[1]!.tag, "ul");
    assert.deepEqual(right[1]!.items, ["one", "two"]);

    page = await run(page, [{ op: "moveNode", nodeId: "x1", toSectionId: section, index: 0 }]);
    assert.equal((flat(page)[0] as Prose).text, "Left");
    const afterLast = (flat(page).find((n): n is Block => n.kind === "block")!).rows[0]![0]!.children;
    assert.deepEqual(afterLast.map((c) => c.id), ["marked"]);

    page = await run(page, [{ op: "moveNode", nodeId: "marked", toBlockId: columns.id, row: 0, col: 1, index: 0 }]);
    const moved = (flat(page).find((n): n is Block => n.kind === "block")!).rows[0]!;
    assert.equal(moved[0]!.children.length, 0);
    assert.equal(moved[1]!.children[0]!.id, "marked");
    assert.deepEqual(moved[1]!.children[0]!.marks, [{ type: "bold", start: 0, end: 5 }, { type: "italic", start: 6, end: 11 }]);

    const nested = await commit(ctx, page.fileId, page.revisionId, [
      { op: "moveNode", nodeId: columns.id, toBlockId: columns.id, row: 0, col: 0, index: 0 },
    ]);
    assert.equal(nested.ok, false);
  });

  test("edits, retagging, option changes and removal land in the Doc", async () => {
    let page = await blank();
    const section = page.sections[0]!.id;
    page = await run(page, [
      { op: "insertProse", sectionId: section, index: 0, node: prose("a", "Title", "h1") },
      { op: "insertProse", sectionId: section, index: 1, node: prose("b", "Body", "p") },
      { op: "insertProse", sectionId: section, index: 2, node: prose("c", "Tail", "p") },
    ]);
    const [h, b, c] = flat(page).map((n) => n.id);
    page = await run(page, [{ op: "replaceText", nodeId: h!, text: "A longer title" }]);
    assert.deepEqual(texts(page), ["h1:A longer title", "p:Body", "p:Tail"]);
    page = await run(page, [{ op: "replaceText", nodeId: b!, text: "B" }, { op: "setTag", nodeId: c!, tag: "h2" }]);
    assert.deepEqual(texts(page), ["h1:A longer title", "p:B", "h2:Tail"]);
    page = await run(page, [{ op: "removeNode", nodeId: b! }]);
    assert.deepEqual(texts(page), ["h1:A longer title", "h2:Tail"]);
    // Ids survive: the named ranges still point at the right paragraphs after edits above them.
    assert.deepEqual(flat(page).map((n) => n.id), [h, c]);
  });

  test("a failed batch changes nothing and reports a Docs 400", async () => {
    const page = await blank();
    const before = (await mock.client().fetchDocument("t", page.fileId)).revisionId;
    await assert.rejects(
      () => mock.client().batchUpdate("t", page.fileId, [{ insertText: { text: "ok", location: { index: 1 } } }, { insertText: { text: "no", location: { index: 999 } } }]),
      /Docs write failed \(400\)/,
    );
    const after = await mock.client().fetchDocument("t", page.fileId);
    assert.equal(after.revisionId, before);
    assert.equal(JSON.stringify(after.body).includes('"ok'), false);
  });

  test("the last newline of the body cannot be deleted, and unmodelled requests fail loudly", async () => {
    const page = await blank();
    await assert.rejects(() => mock.client().batchUpdate("t", page.fileId, [{ deleteContentRange: { range: { startIndex: 1, endIndex: 2 } } }]), /newline character at the end/);
    await assert.rejects(() => mock.client().batchUpdate("t", page.fileId, [{ replaceAllText: {} }]), /not modelled/);
  });

  test("named ranges widen around typed text and skip text typed at their start", async () => {
    const client = mock.client();
    const doc = mock.create("N");
    const id = doc.documentId!;
    await client.batchUpdate("t", id, [
      { insertText: { text: "abc", location: { index: 1 } } },
      { createNamedRange: { name: "pg/node/x", range: { startIndex: 1, endIndex: 5 } } },
    ]);
    await client.batchUpdate("t", id, [{ insertText: { text: "Z", location: { index: 2 } } }]);
    let ranges = (await client.fetchDocument("t", id)).namedRanges!["pg/node/x"]!.namedRanges![0]!.ranges![0]!;
    assert.deepEqual(ranges, { startIndex: 1, endIndex: 6 });
    await client.batchUpdate("t", id, [{ insertText: { text: "Q", location: { index: 1 } } }]);
    ranges = (await client.fetchDocument("t", id)).namedRanges!["pg/node/x"]!.namedRanges![0]!.ranges![0]!;
    assert.deepEqual(ranges, { startIndex: 2, endIndex: 7 });
  });

  test("external edits and suggestions show up as drift and pending suggestions", async () => {
    let page = await blank();
    page = await run(page, [{ op: "insertProse", sectionId: page.sections[0]!.id, index: 0, node: prose("a", "Original", "p") }]);
    mock.editExternally(page.fileId, [{ insertText: { text: "Edited ", location: { index: 1 } } }]);
    const payload = await getPage(ctx, page.fileId);
    assert.notEqual(payload?.page.revisionId, page.revisionId);
    assert.equal((payload!.page.sections[0]!.children[0] as Prose).text, "Edited Original");
    const meta = await mock.client().driveMeta!("t", page.fileId);
    assert.equal(meta.lastModifiedBy?.email, "pat@example.com");
    const stale = await commit(ctx, page.fileId, page.revisionId, []);
    assert.equal(stale.ok, false);
    assert.equal(stale.ok === false && stale.code, "conflict");
    mock.suggest(page.fileId, 0);
    assert.equal((await getPage(ctx, page.fileId))?.pendingSuggestions, 1);
  });

  test("load imports Docs JSON, and list and folder lookups work", async () => {
    const id = mock.load({ title: "Imported", body: { content: [{ startIndex: 0, endIndex: 1 }, { startIndex: 1, endIndex: 8, paragraph: { elements: [{ textRun: { content: "Imported\n" } }], paragraphStyle: { namedStyleType: "HEADING_1" } } }] } }, { id: "imp", folders: ["folderA"] });
    assert.equal(id, "imp");
    const client = mock.client();
    assert.deepEqual((await client.listDocuments("t", ["folderA"])).map((d) => d.id), ["imp"]);
    assert.deepEqual(await client.listDocuments("t", ["other"]), []);
    assert.deepEqual(await client.parentsOf!("t", "imp"), ["folderA"]);
    const page = parseDocument(await client.fetchDocument("t", "imp"));
    assert.deepEqual(texts(page), ["h1:Imported"]);
    await assert.rejects(() => client.fetchDocument("t", "missing"), /\(404\)/);
  });

  test("setMetadata creates, appends, updates mixed-case keys, deletes, and recreates the metadata table (#449)", async () => {
    let page = await blank();
    assert.deepEqual(page.metadata, {});

    // New Doc has no metadata table: create it with title + description.
    page = await run(page, [
      { op: "setMetadata", key: "title", value: "First Title" },
      { op: "setMetadata", key: "description", value: "First Desc" },
    ]);
    assert.deepEqual(page.metadata, { title: "First Title", description: "First Desc" });
    const reloaded1 = await getPage(ctx, page.fileId);
    assert.deepEqual(reloaded1?.page.metadata, { title: "First Title", description: "First Desc" });

    // Append a missing key row and update an existing key with mixed casing.
    page = await run(page, [
      { op: "setMetadata", key: "Title", value: "Updated Title" },
      { op: "setMetadata", key: "author", value: "Ada" },
    ]);
    assert.deepEqual(page.metadata, { title: "Updated Title", description: "First Desc", author: "Ada" });

    // Delete one key (row) while keeping the others.
    page = await run(page, [{ op: "setMetadata", key: "description", value: "" }]);
    assert.deepEqual(page.metadata, { title: "Updated Title", author: "Ada" });

    // Delete the remaining keys: removes the metadata table and pg/meta.
    page = await run(page, [
      { op: "setMetadata", key: "title", value: "" },
      { op: "setMetadata", key: "author", value: "" },
    ]);
    assert.deepEqual(page.metadata, {});
    const afterEmpty = await mock.client().fetchDocument("t", page.fileId);
    assert.equal(afterEmpty.namedRanges?.["pg/meta"], undefined);
    assert.ok(!(afterEmpty.body?.content ?? []).some((el) => el.table));

    // Re-setting metadata recreates the table cleanly.
    page = await run(page, [{ op: "setMetadata", key: "description", value: "Recreated" }]);
    assert.deepEqual(page.metadata, { description: "Recreated" });
    const reloaded2 = await getPage(ctx, page.fileId);
    assert.deepEqual(reloaded2?.page.metadata, { description: "Recreated" });
  });

  test("single commit mixes insertProse, replaceText, and setMetadata including set -> clear -> set", async () => {
    let page = await blank();
    const section = page.sections[0]!.id;
    page = await run(page, [
      { op: "insertProse", sectionId: section, index: 0, node: prose("h", "Heading", "h1") },
      { op: "replaceText", nodeId: "h", text: "Updated Heading" },
      { op: "setMetadata", key: "title", value: "Draft" },
      { op: "setMetadata", key: "title", value: "" },
      { op: "setMetadata", key: "title", value: "Final Title" },
      { op: "setMetadata", key: "description", value: "Final Desc" },
    ]);
    assert.deepEqual(texts(page), ["h1:Updated Heading"]);
    assert.deepEqual(page.metadata, { title: "Final Title", description: "Final Desc" });
  });

  test("insertTableRow and deleteTableRow validate table start, row index, and last-row deletion", async () => {
    const page = await run(await blank(), [{ op: "setMetadata", key: "title", value: "One" }]);
    const doc = await mock.client().fetchDocument("t", page.fileId);
    const table = (doc.body?.content ?? []).find((el) => el.table);
    assert.ok(table?.startIndex != null);
    const client = mock.client();

    await assert.rejects(
      () => client.batchUpdate("t", page.fileId, [{ insertTableRow: { tableCellLocation: { tableStartLocation: { index: 999 }, rowIndex: 0 }, insertBelow: true } }]),
      /no table starts/,
    );
    await assert.rejects(
      () => client.batchUpdate("t", page.fileId, [{ insertTableRow: { tableCellLocation: { tableStartLocation: { index: table.startIndex }, rowIndex: 99 }, insertBelow: true } }]),
      /outside the table/,
    );
    await assert.rejects(
      () => client.batchUpdate("t", page.fileId, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: { index: 999 }, rowIndex: 0 } } }]),
      /no table starts/,
    );
    await assert.rejects(
      () => client.batchUpdate("t", page.fileId, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: { index: table.startIndex }, rowIndex: 99 } } }]),
      /outside the table/,
    );

    // Delete row 1, leaving only row 0, then verify deleting the only row fails.
    await client.batchUpdate("t", page.fileId, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: { index: table.startIndex }, rowIndex: 1 } } }]);
    await assert.rejects(
      () => client.batchUpdate("t", page.fileId, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: { index: table.startIndex }, rowIndex: 0 } } }]),
      /only row/,
    );
  });
});
