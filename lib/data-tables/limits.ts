/** v1 caps for Sheets-backed data tables (#320). */
export const DATA_TABLE_BLOCK = "data-table";
export const DATA_TABLE_MAX_ROWS = 50;
export const DATA_TABLE_MAX_COLS = 12;
export const DATA_TABLE_MAX_CELL = 2_000;
export const DATA_TABLE_MAX_BYTES = 256 * 1024;
export const DATA_TABLE_DEFAULT_ROWS = 3;
export const DATA_TABLE_DEFAULT_COLS = 3;
export const DATA_TABLE_TAB = "Sheet1";

export const SHEETS_READS_PER_MINUTE = 60;
export const SHEETS_WRITES_PER_MINUTE = 50;

export function isDataTableName(name: string): boolean {
  return name === DATA_TABLE_BLOCK;
}
