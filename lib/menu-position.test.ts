import assert from "node:assert/strict";
import { test } from "node:test";
import { fitMenuHorizontally } from "./menu-position";

test("fitMenuHorizontally keeps right alignment when the trigger is on the right", () => {
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 1150, triggerRight: 1268, menuWidth: 192, viewportWidth: 1280 }),
    { align: "right" },
  );
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 263, triggerRight: 378, menuWidth: 192, viewportWidth: 390 }),
    { align: "right" },
  );
});

test("fitMenuHorizontally flips to left alignment when a left-edge trigger would clip right-aligned", () => {
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 12, triggerRight: 127, menuWidth: 192, viewportWidth: 390 }),
    { align: "left" },
  );
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 12, triggerRight: 120, menuWidth: 192, viewportWidth: 320 }),
    { align: "left" },
  );
});

test("fitMenuHorizontally clamps with an explicit offset when neither flush edge fits", () => {
  const rightBiased = fitMenuHorizontally({
    triggerLeft: 110,
    triggerRight: 225,
    menuWidth: 220,
    viewportWidth: 320,
  });
  assert.deepEqual(rightBiased, { align: "offset", left: -102 });
  // Resulting viewport span is [8, 228], within [8, 312].
  assert.equal(110 + rightBiased.left, 8);
  assert.equal(110 + rightBiased.left + 220, 228);

  const leftBiased = fitMenuHorizontally({
    triggerLeft: 95,
    triggerRight: 210,
    menuWidth: 220,
    viewportWidth: 320,
  });
  assert.deepEqual(leftBiased, { align: "offset", left: -3 });
  // Resulting viewport span is [92, 312], within [8, 312].
  assert.equal(95 + leftBiased.left, 92);
  assert.equal(95 + leftBiased.left + 220, 312);
});

test("fitMenuHorizontally handles very narrow viewports and zero measurements safely", () => {
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 20, triggerRight: 120, menuWidth: 192, viewportWidth: 180 }),
    { align: "offset", left: -20 },
  );
  assert.deepEqual(
    fitMenuHorizontally({ triggerLeft: 10, triggerRight: 100, menuWidth: 0, viewportWidth: 390 }),
    { align: "right" },
  );
});
