import assert from "node:assert/strict";
import test from "node:test";
import {
  ASPECT_RATIOS,
  clampCropRect,
  fitAspectCrop,
  fullCropRect,
  isFullCrop,
  minCropSize,
  moveCropRect,
  resizeCropRect,
  toPixelCrop,
  type AspectPreset,
  type CropHandle,
  type CropRect,
} from "./crop";

const EPS = 1e-6;

function assertClose(actual: number, expected: number, label = "") {
  assert.ok(Math.abs(actual - expected) <= EPS, `${label} expected ${expected}, got ${actual}`);
}

function assertInBounds(rect: CropRect, w: number, h: number) {
  assert.ok(Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.width) && Number.isFinite(rect.height));
  assert.ok(rect.x >= -EPS, `x=${rect.x} < 0`);
  assert.ok(rect.y >= -EPS, `y=${rect.y} < 0`);
  assert.ok(rect.width >= minCropSize(w, h) - EPS, `width=${rect.width} < min`);
  assert.ok(rect.height >= minCropSize(w, h) - EPS, `height=${rect.height} < min`);
  assert.ok(rect.x + rect.width <= w + EPS, `right=${rect.x + rect.width} > ${w}`);
  assert.ok(rect.y + rect.height <= h + EPS, `bottom=${rect.y + rect.height} > ${h}`);
}

test("fullCropRect and minCropSize handle standard and tiny images", () => {
  assert.deepEqual(fullCropRect(640, 360), { x: 0, y: 0, width: 640, height: 360 });
  assert.equal(minCropSize(640, 360), 24);
  assert.equal(minCropSize(12, 100), 12);
  assert.equal(minCropSize(1, 1), 1);
  assert.equal(minCropSize(0, 0), 1);
});

test("clampCropRect constrains size, position, and non-finite values", () => {
  assert.deepEqual(
    clampCropRect({ x: -20, y: 500, width: 900, height: 5 }, 640, 360),
    { x: 0, y: 336, width: 640, height: 24 },
  );
  assert.deepEqual(
    clampCropRect({ x: Number.NaN, y: -5, width: Number.POSITIVE_INFINITY, height: Number.NaN }, 640, 360),
    { x: 0, y: 0, width: 640, height: 360 },
  );
  assert.deepEqual(
    clampCropRect({ x: 5, y: 5, width: 10, height: 10 }, 1, 1),
    { x: 0, y: 0, width: 1, height: 1 },
  );
});

test("moveCropRect translates without resizing and clamps at all 4 edges", () => {
  const rect: CropRect = { x: 100, y: 50, width: 200, height: 100 };
  assert.deepEqual(moveCropRect(rect, 30, -20, 640, 360), { x: 130, y: 30, width: 200, height: 100 });
  assert.deepEqual(moveCropRect(rect, -500, 0, 640, 360), { x: 0, y: 50, width: 200, height: 100 });
  assert.deepEqual(moveCropRect(rect, 1000, 0, 640, 360), { x: 440, y: 50, width: 200, height: 100 });
  assert.deepEqual(moveCropRect(rect, 0, -500, 640, 360), { x: 100, y: 0, width: 200, height: 100 });
  assert.deepEqual(moveCropRect(rect, 0, 500, 640, 360), { x: 100, y: 260, width: 200, height: 100 });
});

test("fitAspectCrop computes exact centered presets on landscape, portrait, and 1x1 images", () => {
  const fullLand = fullCropRect(640, 360);
  assert.deepEqual(fitAspectCrop(fullLand, "free", 640, 360), fullLand);

  const sqLand = fitAspectCrop(fullLand, "1:1", 640, 360);
  assertClose(sqLand.x, 140);
  assertClose(sqLand.y, 0);
  assertClose(sqLand.width, 360);
  assertClose(sqLand.height, 360);

  const fourThreeLand = fitAspectCrop(fullLand, "4:3", 640, 360);
  assertClose(fourThreeLand.x, 80);
  assertClose(fourThreeLand.y, 0);
  assertClose(fourThreeLand.width, 480);
  assertClose(fourThreeLand.height, 360);

  const sixteenNineLand = fitAspectCrop(fullLand, "16:9", 640, 360);
  assertClose(sixteenNineLand.x, 0);
  assertClose(sixteenNineLand.y, 0);
  assertClose(sixteenNineLand.width, 640);
  assertClose(sixteenNineLand.height, 360);

  // Fits inside an existing sub-selection
  const sub = { x: 100, y: 80, width: 200, height: 200 };
  const sub43 = fitAspectCrop(sub, "4:3", 640, 360);
  assertClose(sub43.x, 100);
  assertClose(sub43.y, 105);
  assertClose(sub43.width, 200);
  assertClose(sub43.height, 150);

  // Portrait 360x640
  const fullPort = fullCropRect(360, 640);
  const sqPort = fitAspectCrop(fullPort, "1:1", 360, 640);
  assertClose(sqPort.x, 0);
  assertClose(sqPort.y, 140);
  assertClose(sqPort.width, 360);
  assertClose(sqPort.height, 360);

  const fourThreePort = fitAspectCrop(fullPort, "4:3", 360, 640);
  assertClose(fourThreePort.x, 0);
  assertClose(fourThreePort.width, 360);
  assertClose(fourThreePort.height, 270);
  assertClose(fourThreePort.y, 185);

  const sixteenNinePort = fitAspectCrop(fullPort, "16:9", 360, 640);
  assertClose(sixteenNinePort.x, 0);
  assertClose(sixteenNinePort.width, 360);
  assertClose(sixteenNinePort.height, 202.5);
  assertClose(sixteenNinePort.y, 218.75);

  // Tiny 1x1 PNG never produces NaN or inverted bounds
  for (const preset of ["free", "1:1", "4:3", "16:9"] as AspectPreset[]) {
    const tiny = fitAspectCrop(fullCropRect(1, 1), preset, 1, 1);
    assert.deepEqual(tiny, { x: 0, y: 0, width: 1, height: 1 });
  }

  // Very narrow selection expands to satisfy minCropSize within image bounds
  const narrow = fitAspectCrop({ x: 10, y: 10, width: 24, height: 24 }, "16:9", 640, 360);
  assertInBounds(narrow, 640, 360);
  assertClose(narrow.width / narrow.height, 16 / 9);
});

test("resizeCropRect handles all 8 handles in free mode and anchors opposite edges", () => {
  const base: CropRect = { x: 100, y: 80, width: 200, height: 120 };
  const w = 640;
  const h = 360;

  const nw = resizeCropRect(base, "nw", -20, -10, "free", w, h);
  assert.deepEqual(nw, { x: 80, y: 70, width: 220, height: 130 });

  const n = resizeCropRect(base, "n", 99, 20, "free", w, h);
  assert.deepEqual(n, { x: 100, y: 100, width: 200, height: 100 });

  const ne = resizeCropRect(base, "ne", 40, -20, "free", w, h);
  assert.deepEqual(ne, { x: 100, y: 60, width: 240, height: 140 });

  const e = resizeCropRect(base, "e", 50, 99, "free", w, h);
  assert.deepEqual(e, { x: 100, y: 80, width: 250, height: 120 });

  const se = resizeCropRect(base, "se", -30, 40, "free", w, h);
  assert.deepEqual(se, { x: 100, y: 80, width: 170, height: 160 });

  const s = resizeCropRect(base, "s", 99, -20, "free", w, h);
  assert.deepEqual(s, { x: 100, y: 80, width: 200, height: 100 });

  const sw = resizeCropRect(base, "sw", -30, 20, "free", w, h);
  assert.deepEqual(sw, { x: 70, y: 80, width: 230, height: 140 });

  const west = resizeCropRect(base, "w", 30, 99, "free", w, h);
  assert.deepEqual(west, { x: 130, y: 80, width: 170, height: 120 });
});

test("resizeCropRect enforces minCropSize and image boundaries in free mode", () => {
  const base: CropRect = { x: 100, y: 80, width: 100, height: 100 };
  const shrunk = resizeCropRect(base, "nw", 500, 500, "free", 640, 360);
  assert.deepEqual(shrunk, { x: 176, y: 156, width: 24, height: 24 });

  const expanded = resizeCropRect(base, "se", 2000, 2000, "free", 640, 360);
  assert.deepEqual(expanded, { x: 100, y: 80, width: 540, height: 280 });

  const expandedNw = resizeCropRect(base, "nw", -2000, -2000, "free", 640, 360);
  assert.deepEqual(expandedNw, { x: 0, y: 0, width: 200, height: 180 });
});

test("resizeCropRect preserves locked aspect ratios across all 8 handles", () => {
  const w = 640;
  const h = 360;
  const handles: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const presets: Exclude<AspectPreset, "free">[] = ["1:1", "4:3", "16:9"];

  for (const preset of presets) {
    const ratio = ASPECT_RATIOS[preset]!;
    const start = fitAspectCrop({ x: 160, y: 60, width: 240, height: 240 }, preset, w, h);

    for (const handle of handles) {
      const grow = resizeCropRect(start, handle, handle.includes("w") ? -40 : 40, handle.includes("n") ? -30 : 30, preset, w, h);
      assertInBounds(grow, w, h);
      assertClose(grow.width / grow.height, ratio, `${preset} ${handle} grow ratio`);

      const shrink = resizeCropRect(start, handle, handle.includes("w") ? 500 : -500, handle.includes("n") ? 500 : -500, preset, w, h);
      assertInBounds(shrink, w, h);
      assertClose(shrink.width / shrink.height, ratio, `${preset} ${handle} shrink ratio`);

      const explode = resizeCropRect(start, handle, handle.includes("w") ? -2000 : 2000, handle.includes("n") ? -2000 : 2000, preset, w, h);
      assertInBounds(explode, w, h);
      assertClose(explode.width / explode.height, ratio, `${preset} ${handle} explode ratio`);
    }
  }
});

test("resizeCropRect anchors opposite corners on locked-aspect corner drags", () => {
  const base: CropRect = { x: 100, y: 60, width: 160, height: 160 };
  const se = resizeCropRect(base, "se", 40, 0, "1:1", 640, 360);
  assert.deepEqual(se, { x: 100, y: 60, width: 200, height: 200 });

  const nw = resizeCropRect(base, "nw", 0, -40, "1:1", 640, 360);
  assert.deepEqual(nw, { x: 60, y: 20, width: 200, height: 200 });

  const ne = resizeCropRect(base, "ne", 40, 0, "1:1", 640, 360);
  assert.deepEqual(ne, { x: 100, y: 20, width: 200, height: 200 });

  const sw = resizeCropRect(base, "sw", -40, 0, "1:1", 640, 360);
  assert.deepEqual(sw, { x: 60, y: 60, width: 200, height: 200 });
});

test("toPixelCrop rounds and clamps strictly to integer bounds with sw, sh >= 1", () => {
  assert.deepEqual(toPixelCrop({ x: 140.4, y: 0, width: 359.8, height: 360 }, 640, 360), {
    sx: 140,
    sy: 0,
    sw: 360,
    sh: 360,
  });
  assert.deepEqual(toPixelCrop({ x: 639.9, y: 359.9, width: 1, height: 1 }, 640, 360), {
    sx: 639,
    sy: 359,
    sw: 1,
    sh: 1,
  });
  assert.deepEqual(toPixelCrop({ x: 280.6, y: 0, width: 359.4, height: 360 }, 640, 360), {
    sx: 281,
    sy: 0,
    sw: 359,
    sh: 360,
  });
  assert.deepEqual(toPixelCrop({ x: 0, y: 0, width: 1, height: 1 }, 1, 1), {
    sx: 0,
    sy: 0,
    sw: 1,
    sh: 1,
  });
});

test("isFullCrop detects full image crops within half-pixel tolerance", () => {
  assert.equal(isFullCrop({ x: 0, y: 0, width: 640, height: 360 }, 640, 360), true);
  assert.equal(isFullCrop({ x: 0.4, y: 0.2, width: 639.6, height: 359.8 }, 640, 360), true);
  assert.equal(isFullCrop({ x: 1, y: 0, width: 639, height: 360 }, 640, 360), false);
  assert.equal(isFullCrop({ x: 140, y: 0, width: 360, height: 360 }, 640, 360), false);
});
