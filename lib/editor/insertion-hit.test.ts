import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INSERT_HIT_COARSE,
  INSERT_HIT_FINE,
  INSERT_MARK_COARSE,
  INSERT_MARK_FINE,
  INSERT_MENU_OFFSET,
  INSERT_REACH,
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
