import { createHash } from "node:crypto";
import {
  DATA_TABLE_MAX_BYTES,
  DATA_TABLE_MAX_CELL,
  DATA_TABLE_MAX_COLS,
  DATA_TABLE_MAX_ROWS,
} from "./limits";

export type DataTableGrid = {
  headerRow: boolean;
  rows: string[][];
  truncated: boolean;
  sourceRows: number;
  sourceCols: number;
};

export type VisibleSheet = {
  tabName: string;
  hiddenRows: ReadonlySet<number>;
  hiddenCols: ReadonlySet<number>;
  values: string[][];
};

/** Column index 0 → A, 11 → L. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function quoteTab(tabName: string): string {
  return `'${tabName.replaceAll("'", "''")}'`;
}

/** A1 range covering `rows` × `cols` starting at A1. */
export function a1Range(tabName: string, rows: number, cols: number): string {
  const lastRow = Math.max(1, rows);
  const lastCol = Math.max(1, cols);
  return `${quoteTab(tabName)}!A1:${columnLetter(lastCol - 1)}${lastRow}`;
}

export function emptyGrid(headerRow = true, rows = 3, cols = 3): DataTableGrid {
  const grid = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => (headerRow && r === 0 ? `Column ${c + 1}` : "")),
  );
  return { headerRow, rows: grid, truncated: false, sourceRows: rows, sourceCols: cols };
}

export function gridHash(grid: Pick<DataTableGrid, "headerRow" | "rows">): string {
  return createHash("sha256").update(JSON.stringify({ headerRow: grid.headerRow, rows: grid.rows })).digest("hex");
}

export function clipCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  return text.length > DATA_TABLE_MAX_CELL ? text.slice(0, DATA_TABLE_MAX_CELL) : text;
}

export function normalizeGrid(input: { headerRow?: boolean; rows: unknown }): DataTableGrid {
  if (!Array.isArray(input.rows)) throw new Error("rows must be an array");
  const sourceRows = input.rows.length;
  const sourceCols = input.rows.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
  const truncated = sourceRows > DATA_TABLE_MAX_ROWS || sourceCols > DATA_TABLE_MAX_COLS;
  const rows = input.rows.slice(0, DATA_TABLE_MAX_ROWS).map((row) => {
    const cells = Array.isArray(row) ? row : [];
    const padded = Array.from({ length: Math.min(DATA_TABLE_MAX_COLS, Math.max(cells.length, 1)) }, (_, i) => clipCell(cells[i]));
    return padded;
  });
  const width = Math.max(1, ...rows.map((row) => row.length), 1);
  const aligned = rows.map((row) => Array.from({ length: Math.min(width, DATA_TABLE_MAX_COLS) }, (_, i) => row[i] ?? ""));
  if (aligned.length === 0) aligned.push(Array.from({ length: Math.min(width, DATA_TABLE_MAX_COLS) }, () => ""));
  const bytes = Buffer.byteLength(JSON.stringify(aligned), "utf8");
  if (bytes > DATA_TABLE_MAX_BYTES) throw new Error("The table is too large to save.");
  return {
    headerRow: input.headerRow !== false,
    rows: aligned,
    truncated,
    sourceRows,
    sourceCols: Math.max(sourceCols, width),
  };
}

/** Drop hidden rows/columns, then cap at 50×12. */
export function visibleGrid(sheet: VisibleSheet, headerRow: boolean): DataTableGrid {
  const visibleRows = sheet.values
    .map((row, index) => ({ row, index }))
    .filter(({ index }) => !sheet.hiddenRows.has(index));
  const width = sheet.values.reduce((max, row) => Math.max(max, row.length), 0);
  const visibleCols = Array.from({ length: width }, (_, index) => index).filter((index) => !sheet.hiddenCols.has(index));
  const sourceRows = visibleRows.length;
  const sourceCols = visibleCols.length;
  const sliced = visibleRows.slice(0, DATA_TABLE_MAX_ROWS).map(({ row }) =>
    visibleCols.slice(0, DATA_TABLE_MAX_COLS).map((col) => clipCell(row[col] ?? "")),
  );
  if (sliced.length === 0) sliced.push([""]);
  const cols = Math.max(1, ...sliced.map((row) => row.length));
  return {
    headerRow,
    rows: sliced.map((row) => Array.from({ length: cols }, (_, i) => row[i] ?? "")),
    truncated: sourceRows > DATA_TABLE_MAX_ROWS || sourceCols > DATA_TABLE_MAX_COLS,
    sourceRows,
    sourceCols,
  };
}

export function truncationMessage(grid: DataTableGrid): string | null {
  if (!grid.truncated) return null;
  return `Showing the first ${DATA_TABLE_MAX_ROWS} rows × ${DATA_TABLE_MAX_COLS} columns. This Sheet has ${grid.sourceRows} visible rows and ${grid.sourceCols} visible columns.`;
}
