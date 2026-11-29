import assert from "node:assert/strict";
import test from "node:test";
import { normalizeTables } from "./docs";

test("normalizeTables copies the API's tableRows to rows, nested tables too", () => {
  const inner = { table: { rows: 1, columns: 1, tableRows: [{ tableCells: [{ content: [] }] }] } };
  const outer = { table: { rows: 1, columns: 1, tableRows: [{ tableCells: [{ content: [inner] }] }] } };
  normalizeTables([outer as never]);
  assert.equal(Array.isArray(outer.table.rows), true);
  assert.equal(Array.isArray((inner.table as { rows: unknown }).rows), true);
});

test("normalizeTables leaves a table that already has rows alone", () => {
  const table = { rows: [{ tableCells: [] }] };
  normalizeTables([{ table } as never]);
  assert.deepEqual(table.rows, [{ tableCells: [] }]);
});
