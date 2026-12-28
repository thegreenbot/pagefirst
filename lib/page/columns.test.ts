import assert from "node:assert/strict";
import test from "node:test";
import { columnsLayoutCss, dragDivider, equalWidths, moveInOrder, readLayout, setWidth, writeLayout } from "./columns";

test("a block with no tokens keeps equal widths and source order", () => {
  const { layout, rest } = readLayout(["contained"], 2);
  assert.deepEqual(layout, { widths: [50, 50], order: [1, 2], stack: [1, 2] });
  assert.deepEqual(rest, ["contained"]);
  assert.deepEqual(equalWidths(3), [34, 33, 33]);
});

test("tokens round trip, and defaults write nothing", () => {
  const options = ["contained", "cols-70-30", "stack-2-1"];
  const { layout, rest } = readLayout(options, 2);
  assert.deepEqual(layout.widths, [70, 30]);
  assert.deepEqual(layout.stack, [2, 1]);
  assert.deepEqual(writeLayout(rest, layout), options);
  assert.deepEqual(writeLayout(["contained"], readLayout([], 2).layout), ["contained"]);
});

test("tokens that do not fit the block are ignored and dropped", () => {
  const { layout, rest } = readLayout(["cols-70-20", "cols-90-10", "cols-60-30-10", "order-1-1"], 2);
  assert.deepEqual(layout.widths, [50, 50]);
  assert.deepEqual(layout.order, [1, 2]);
  assert.deepEqual(rest, []);
});

test("dragDivider snaps near common ratios and keeps a minimum width", () => {
  assert.deepEqual(dragDivider([50, 50], 0, 61), [60, 40]);
  assert.deepEqual(dragDivider([50, 50], 0, 52), [50, 50]);
  assert.deepEqual(dragDivider([50, 50], 0, 5), [15, 85]);
  assert.deepEqual(dragDivider([50, 50], 0, 99), [85, 15]);
  assert.deepEqual(dragDivider([40, 30, 30], 1, 58, false), [40, 18, 42]);
  assert.equal(dragDivider([40, 30, 30], 0, 55, false).reduce((a, b) => a + b, 0), 100);
});

test("setWidth keeps the total at 100 or refuses", () => {
  assert.deepEqual(setWidth([50, 50], 0, 65), [65, 35]);
  assert.deepEqual(setWidth([40, 30, 30], 0, 52), [52, 24, 24]);
  assert.equal(setWidth([50, 50], 0, 10), null);
  assert.equal(setWidth([50, 50], 0, 90), null);
});

test("moveInOrder reorders a stack list", () => {
  assert.deepEqual(moveInOrder([1, 2, 3], 2, 0), [3, 1, 2]);
});

test("css is emitted only for valid tokens, scoped to the block", () => {
  const css = columnsLayoutCss([["contained", "cols-60-40", "stack-2-1"], ["cols-60-40", "order-2-1", "cols-90-20", "stack-1-1"]]);
  assert.equal((css.match(/cols-60-40/g) ?? []).length, 1);
  assert.match(css, /\.columns\.cols-60-40\{display:grid;grid-auto-flow:row;grid-template-columns:60fr 40fr\}/);
  assert.match(css, /max-width:calc\(48rem - 0\.02px\)\)\{\.columns\.stack-2-1>:nth-child\(1\)\{order:2\}\.columns\.stack-2-1>:nth-child\(2\)\{order:1\}/);
  assert.match(css, /min-width:48rem\)\{\.columns\.order-2-1>:nth-child\(1\)\{order:2\}/);
  assert.doesNotMatch(css, /cols-90|stack-1-1|contained/);
  assert.equal(columnsLayoutCss([]), "");
});

test("equal columns get a side-by-side rule even though they write no width token", () => {
  const css = columnsLayoutCss([[]]);
  assert.match(css, /\.columns>div\{min-width:0\}/);
  assert.match(css, /min-width:48rem\)\{\.columns:not\(\[class\*="cols-"\]\)\{display:grid;grid-auto-flow:column;grid-auto-columns:minmax\(0,1fr\)\}\}/);
  assert.doesNotMatch(columnsLayoutCss([["cols-60-40"]]), /:not\(/);
});

test("the shared renderer applies widths and order to the published page", async () => {
  const { aboutFixture } = await import("./fixture");
  const { renderPage } = await import("@/lib/theme/engine");
  const { getDefaultTheme } = await import("@/lib/theme/package");
  const page = aboutFixture();
  const block = page.sections.flatMap((s) => s.children).find((c) => c.kind === "block" && c.name === "columns");
  assert.ok(block && block.kind === "block");
  block.options = ["contained", "cols-70-30", "stack-2-1"];
  const { html } = renderPage(page, getDefaultTheme(), { mode: "publish" });
  assert.match(html, /class="columns contained cols-70-30 stack-2-1"/);
  assert.match(html, /grid-template-columns:70fr 30fr/);
  assert.match(html, /\.columns\.stack-2-1>:nth-child\(1\)\{order:2\}/);
  block.options = ["contained"];
  const equal = renderPage(page, getDefaultTheme(), { mode: "publish" }).html;
  assert.doesNotMatch(equal, /cols-70-30|fr 30fr/);
  assert.match(equal, /@media \(min-width:48rem\)\{\.columns\{grid-auto-flow:column;grid-auto-columns:1fr/);
  // A site locked to an older theme package lacks that rule; the page itself must still lay equal columns out.
  assert.match(equal, /\.columns:not\(\[class\*="cols-"\]\)\{display:grid;grid-auto-flow:column/);
});

test("stack order converts between slots and cells", async () => {
  const { stackedCells, stackFromCells } = await import("./columns");
  assert.deepEqual(stackedCells([2, 3, 1]), [2, 0, 1]);
  assert.deepEqual(stackFromCells([2, 0, 1]), [2, 3, 1]);
  assert.deepEqual(stackFromCells(stackedCells([3, 1, 2])), [3, 1, 2]);
});
