import assert from "node:assert/strict";
import { test } from "node:test";
import type { Section } from "@/lib/page/types";
import { cellInsertionSlots, insertionSlots, type NodeRect } from "./insertion-slots";

const p = (id: string) => ({ kind: "prose" as const, id, tag: "p" as const, text: id });
const rect = (id: string, top: number, bottom: number): NodeRect => ({ id, top, bottom, left: 10, right: 110 });

test("offers a slot at the start, between and at the end of a section", () => {
  const sections: Section[] = [{ id: "s1", style: [], children: [p("a"), p("b")] }];
  const slots = insertionSlots(sections, [rect("s1", 0, 200), rect("a", 20, 60), rect("b", 100, 140)]);
  assert.deepEqual(
    slots.map((slot) => [slot.index, slot.y]),
    [
      [0, 20],
      [1, 80],
      [2, 140],
    ],
  );
  assert.equal(slots[0]!.sectionId, "s1");
  assert.equal(slots[1]!.label, "Add between blocks 1 and 2 of section 1");
});

test("an empty section gets one slot", () => {
  const sections: Section[] = [{ id: "s1", style: [], children: [] }];
  const slots = insertionSlots(sections, [rect("s1", 30, 30)]);
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.index, 0);
  assert.equal(slots[0]!.label, "Add to empty section 1");
});

test("skips boundaries whose neighbours are not laid out yet", () => {
  const sections: Section[] = [{ id: "s1", style: [], children: [p("a"), p("b")] }];
  const slots = insertionSlots(sections, [rect("s1", 0, 200), rect("a", 20, 60)]);
  assert.deepEqual(
    slots.map((slot) => slot.index),
    [0],
  );
  assert.deepEqual(insertionSlots(sections, []), []);
});

test("falls back to a child's width when the theme does not tag sections", () => {
  const sections: Section[] = [{ id: "s1", style: [], children: [p("a")] }];
  const slots = insertionSlots(sections, [rect("a", 20, 60)]);
  assert.deepEqual(
    slots.map((slot) => [slot.index, slot.y, slot.left, slot.right]),
    [
      [0, 20, 10, 110],
      [1, 60, 10, 110],
    ],
  );
});

test("columns cells get start, between and end slots with column labels", () => {
  const sections: Section[] = [
    {
      id: "s1",
      style: [],
      children: [
        {
          kind: "block",
          id: "cols",
          name: "columns",
          options: [],
          rows: [[{ id: "c1", children: [p("left")] }, { id: "c2", children: [] }]],
        },
      ],
    },
  ];
  const rects: NodeRect[] = [
    { id: "s1", top: 0, bottom: 200, left: 0, right: 200 },
    {
      id: "cols",
      top: 20,
      bottom: 120,
      left: 0,
      right: 200,
      cells: [
        { top: 20, bottom: 120, left: 0, right: 90 },
        { top: 20, bottom: 120, left: 110, right: 200 },
      ],
    },
    { id: "left", top: 30, bottom: 50, left: 0, right: 90 },
  ];
  const slots = cellInsertionSlots(sections, rects, "cols");
  assert.deepEqual(
    slots.map((slot) => [slot.cell?.col, slot.index, slot.y, slot.label]),
    [
      [0, 0, 30, "Add at the start of column 1 of 2 of Columns block"],
      [0, 1, 50, "Add at the end of column 1 of 2 of Columns block"],
      [1, 0, 70, "Add to empty column 2 of 2 of Columns block"],
    ],
  );
  assert.deepEqual(cellInsertionSlots(sections, rects, null), []);
});
