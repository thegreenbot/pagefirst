import assert from "node:assert/strict";
import test from "node:test";
import type { InsertionSlot } from "./insertion-slots";
import { duplicateNode, moveTarget, nearestSlot, nodeLabel, nodeSnippet } from "./reorder";
import type { Block, Section } from "@/lib/page/types";

const p = (id: string, text = id) => ({ kind: "prose" as const, id, tag: "p" as const, text });
const sections: Section[] = [
  { id: "s1", style: [], children: [p("a"), p("b"), p("c")] },
  { id: "s2", style: [], children: [p("d")] },
];

test("moveTarget counts the index after the node is taken out", () => {
  assert.deepEqual(moveTarget(sections, "a", { sectionId: "s1", index: 2 }), { toSectionId: "s1", index: 1 });
  assert.deepEqual(moveTarget(sections, "c", { sectionId: "s1", index: 0 }), { toSectionId: "s1", index: 0 });
  assert.deepEqual(moveTarget(sections, "a", { sectionId: "s1", index: 3 }), { toSectionId: "s1", index: 2 });
});

test("moveTarget is null when the node would not move", () => {
  assert.equal(moveTarget(sections, "b", { sectionId: "s1", index: 1 }), null);
  assert.equal(moveTarget(sections, "b", { sectionId: "s1", index: 2 }), null);
  assert.equal(moveTarget(sections, "zzz", { sectionId: "s1", index: 0 }), null);
});

test("moveTarget keeps the slot's index across sections", () => {
  assert.deepEqual(moveTarget(sections, "a", { sectionId: "s2", index: 1 }), { toSectionId: "s2", index: 1 });
});

test("nearestSlot picks the closest boundary within reach", () => {
  const slot = (key: string, y: number): InsertionSlot => ({ key, sectionId: "s1", index: 0, y, left: 0, right: 10, label: key });
  const slots = [slot("a", 10), slot("b", 100)];
  assert.equal(nearestSlot(slots, 70)?.key, "b");
  assert.equal(nearestSlot(slots, 50, 20), null);
  assert.equal(nearestSlot([], 5), null);
});

test("labels and snippets name a node", () => {
  const block: Block = { kind: "block", id: "b", name: "hero", options: [], rows: [[{ id: "c", children: [p("x", "A   long\nheadline")] }]] };
  assert.equal(nodeLabel(block), "Hero");
  assert.equal(nodeSnippet(block), "A long headline");
  assert.equal(nodeLabel({ kind: "prose", id: "h", tag: "h2", text: "T" }), "Heading");
  assert.equal(nodeSnippet(p("y", "z".repeat(60))).length, 40);
});

test("duplicateNode gives every node and cell a new id and keeps the content", () => {
  const block: Block = { kind: "block", id: "b", name: "columns", options: ["contained"], rows: [[{ id: "c1", children: [p("x", "L")] }, { id: "c2", children: [p("y", "R")] }]] };
  const copy = duplicateNode(block) as Block;
  const ids = (b: Block) => [b.id, ...b.rows.flat().flatMap((cell) => [cell.id, ...cell.children.map((child) => child.id)])];
  assert.equal(new Set([...ids(block), ...ids(copy)]).size, ids(block).length * 2);
  assert.deepEqual(copy.options, ["contained"]);
  assert.deepEqual(copy.rows.flat().map((cell) => cell.children[0]?.text), ["L", "R"]);
  const prose = duplicateNode(p("q", "hello"));
  assert.notEqual(prose.id, "q");
});
