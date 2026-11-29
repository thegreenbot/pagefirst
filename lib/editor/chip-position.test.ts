import assert from "node:assert/strict";
import { test } from "node:test";
import { clampY, nearestSide, parsePosition } from "./chip-position";

test("parsePosition accepts a saved dock and rejects junk", () => {
  assert.deepEqual(parsePosition('{"side":"left","y":120}'), { side: "left", y: 120 });
  for (const raw of [null, "", "nope", "[]", '{"side":"top","y":1}', '{"side":"left","y":"1"}', '{"side":"left"}']) {
    assert.equal(parsePosition(raw), null);
  }
});

test("clampY keeps the chip inside the visible area, above the keyboard", () => {
  assert.equal(clampY(-50, 40, 800), 8);
  assert.equal(clampY(300, 40, 800), 300);
  assert.equal(clampY(790, 40, 800), 752);
  // A keyboard leaves 300px: the chip moves up with it.
  assert.equal(clampY(500, 40, 300), 252);
  // A viewport too short for the chip still returns a sane value.
  assert.equal(clampY(100, 40, 30), 8);
});

test("nearestSide docks to the closer edge", () => {
  assert.equal(nearestSide(100, 1000), "left");
  assert.equal(nearestSide(600, 1000), "right");
});
