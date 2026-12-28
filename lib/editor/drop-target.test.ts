import assert from "node:assert/strict";
import { test } from "node:test";
import type { Block, Page, Section } from "@/lib/page/types";
import type { InsertionSlot, NodeRect } from "./insertion-slots";
import { EDGE_BAND, resolveDropTarget, siblingMoveIndex } from "./drop-target";

const p = (id: string, text = id) => ({ kind: "prose" as const, id, tag: "p" as const, text });
const columns: Block = {
  kind: "block",
  id: "cols",
  name: "columns",
  options: [],
  rows: [[{ id: "c1", children: [p("left")] }, { id: "c2", children: [p("right")] }]],
};
const sections: Section[] = [
  { id: "s1", style: [], children: [p("intro"), columns] },
];
const page: Page = { fileId: "f", revisionId: "r1", path: "/", metadata: {}, sections };

const rects: NodeRect[] = [
  { id: "s1", top: 0, bottom: 300, left: 0, right: 400 },
  { id: "intro", top: 10, bottom: 40, left: 20, right: 380 },
  {
    id: "cols",
    top: 60,
    bottom: 200,
    left: 20,
    right: 380,
    cells: [
      { top: 70, bottom: 190, left: 20, right: 190 },
      { top: 70, bottom: 190, left: 210, right: 380 },
    ],
  },
  { id: "left", top: 80, bottom: 110, left: 30, right: 180 },
  { id: "right", top: 80, bottom: 110, left: 220, right: 370 },
];

const slots: InsertionSlot[] = [
  { key: "s1:0", sectionId: "s1", index: 0, y: 10, left: 0, right: 400, label: "start" },
  { key: "s1:1", sectionId: "s1", index: 1, y: 50, left: 0, right: 400, label: "mid" },
  { key: "s1:2", sectionId: "s1", index: 2, y: 200, left: 0, right: 400, label: "end" },
];

const always = () => true;

test("the interior of a column is a cell drop for prose", () => {
  const target = resolveDropTarget({
    page,
    node: sections[0]!.children[0]!,
    x: 100,
    y: 130,
    rects,
    slots,
    canDropSibling: always,
  });
  assert.equal(target?.kind, "cell");
  if (target?.kind === "cell") {
    assert.equal(target.blockId, "cols");
    assert.equal(target.col, 0);
    assert.equal(target.label, "Drop into Column 1");
  }
});

test("the top and bottom edge bands stay sibling reorder slots", () => {
  const top = resolveDropTarget({
    page,
    node: sections[0]!.children[0]!,
    x: 100,
    y: 60 + EDGE_BAND - 1,
    rects,
    slots,
    canDropSibling: always,
  });
  assert.equal(top?.kind, "sibling");
  const bottom = resolveDropTarget({
    page,
    node: sections[0]!.children[0]!,
    x: 100,
    y: 200 - EDGE_BAND + 1,
    rects,
    slots,
    canDropSibling: always,
  });
  assert.equal(bottom?.kind, "sibling");
});

test("dragging a block over a cell is blocked", () => {
  const target = resolveDropTarget({
    page,
    node: columns,
    x: 100,
    y: 130,
    rects,
    slots,
    canDropSibling: always,
  });
  assert.equal(target?.kind, "blocked");
  if (target?.kind === "blocked") assert.equal(target.label, "Cannot nest blocks");
});

test("prose inside a cell can drop into the other column", () => {
  const target = resolveDropTarget({
    page,
    node: columns.rows[0]![0]!.children[0]!,
    x: 280,
    y: 130,
    rects,
    slots,
    canDropSibling: always,
  });
  assert.equal(target?.kind, "cell");
  if (target?.kind === "cell") assert.equal(target.col, 1);
});

test("siblingMoveIndex lets a cell child land at a top-level slot", () => {
  assert.deepEqual(siblingMoveIndex(page, "left", { sectionId: "s1", index: 0 }), { toSectionId: "s1", index: 0 });
  assert.equal(siblingMoveIndex(page, "intro", { sectionId: "s1", index: 0 }), null);
});
