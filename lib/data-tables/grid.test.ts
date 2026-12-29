import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { a1Range, emptyGrid, gridHash, normalizeGrid, visibleGrid } from "./grid";

describe("data table grid", () => {
  test("caps at 50 by 12 and reports truncation", () => {
    const rows = Array.from({ length: 60 }, (_, r) => Array.from({ length: 14 }, (_, c) => `${r}:${c}`));
    const grid = normalizeGrid({ headerRow: true, rows });
    assert.equal(grid.rows.length, 50);
    assert.equal(grid.rows[0]!.length, 12);
    assert.equal(grid.truncated, true);
    assert.equal(grid.sourceRows, 60);
  });

  test("skips hidden rows and columns", () => {
    const grid = visibleGrid(
      {
        tabName: "Sheet1",
        hiddenRows: new Set([1]),
        hiddenCols: new Set([1]),
        values: [
          ["A", "secret", "B"],
          ["hidden", "x", "y"],
          ["C", "z", "D"],
        ],
      },
      true,
    );
    assert.deepEqual(grid.rows, [
      ["A", "B"],
      ["C", "D"],
    ]);
  });

  test("A1 range quotes the tab and hashes stably", () => {
    assert.equal(a1Range("Sheet1", 3, 3), "'Sheet1'!A1:C3");
    const grid = emptyGrid();
    assert.equal(gridHash(grid), gridHash({ headerRow: true, rows: grid.rows }));
  });
});
