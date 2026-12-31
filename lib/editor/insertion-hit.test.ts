import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INSERT_HIT_COARSE,
  INSERT_HIT_FINE,
  INSERT_MARK_COARSE,
  INSERT_MARK_FINE,
  INSERT_MENU_OFFSET,
  INSERT_REACH,
  pickNearSlot,
} from "./insertion-hit";
import { nearestSlot } from "./reorder";
import type { InsertionSlot } from "./insertion-slots";

test("touch hit target is at least 44×44 and larger than the visible mark", () => {
  assert.ok(INSERT_HIT_COARSE >= 44);
  assert.ok(INSERT_HIT_FINE >= 36);
  assert.ok(INSERT_MARK_FINE < INSERT_HIT_FINE);
  assert.ok(INSERT_MARK_COARSE < INSERT_HIT_COARSE);
});

test("proximity reach covers half the coarse and fine hit boxes", () => {
  assert.ok(INSERT_REACH >= INSERT_HIT_COARSE / 2);
  assert.ok(INSERT_REACH >= INSERT_HIT_FINE / 2);
});

test("desktop flyout offset clears the fine hit box", () => {
  assert.ok(INSERT_MENU_OFFSET > INSERT_HIT_FINE / 2);
});

test("nearestSlot with INSERT_REACH still sees a pointer on the hit-box edge", () => {
  const slot = (key: string, y: number): InsertionSlot => ({
    key,
    sectionId: "s1",
    index: 0,
    y,
    left: 0,
    right: 10,
    label: key,
  });
  const slots = [slot("mid", 100)];
  assert.equal(nearestSlot(slots, 100 + INSERT_HIT_COARSE / 2, INSERT_REACH)?.key, "mid");
  assert.equal(nearestSlot(slots, 100 + INSERT_HIT_FINE / 2, INSERT_REACH)?.key, "mid");
  assert.equal(nearestSlot(slots, 100 + INSERT_REACH + 1, INSERT_REACH), null);
});

test("pickNearSlot keeps the current plus while the pointer stays in its hit box", () => {
  const slot = (key: string, y: number): InsertionSlot => ({
    key,
    sectionId: "s1",
    index: 0,
    y,
    left: 0,
    right: 10,
    label: key,
  });
  const slots = [slot("between", 100), slot("end", 134)];
  assert.equal(pickNearSlot(slots, 100, null, INSERT_HIT_FINE), "between");
  // Bottom of the 40px "between" box is closer to "end", but the pointer is still on "between".
  assert.equal(pickNearSlot(slots, 100 + INSERT_HIT_FINE / 2, "between", INSERT_HIT_FINE), "between");
  assert.equal(pickNearSlot(slots, 134, "between", INSERT_HIT_FINE), "end");
  assert.equal(pickNearSlot(slots, 100, "between", INSERT_HIT_FINE), "between");
  assert.equal(pickNearSlot(slots, null, "between", INSERT_HIT_FINE), null);
});

test("pickNearSlot uses x to distinguish side-by-side column cell slots", () => {
  const leftCol: InsertionSlot = {
    key: "cols:0:0:1",
    sectionId: "s1",
    index: 1,
    y: 120,
    left: 20,
    right: 200,
    label: "Add at the end of column 1 of 2 of Columns block",
    cell: { blockId: "cols", row: 0, col: 0, primary: true },
  };
  const rightCol: InsertionSlot = {
    key: "cols:0:1:1",
    sectionId: "s1",
    index: 1,
    y: 120,
    left: 240,
    right: 420,
    label: "Add at the end of column 2 of 2 of Columns block",
    cell: { blockId: "cols", row: 0, col: 1, primary: true },
  };
  const slots = [leftCol, rightCol];
  assert.equal(pickNearSlot(slots, 120, null, INSERT_HIT_FINE, undefined, 100), "cols:0:0:1");
  assert.equal(pickNearSlot(slots, 120, "cols:0:0:1", INSERT_HIT_FINE, undefined, 300), "cols:0:1:1");
});

