import assert from "node:assert/strict";
import { test } from "node:test";
import type { Section } from "@/lib/page/types";
import { insertionSlots, type NodeRect } from "./insertion-slots";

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
