import { FOLDER_ID } from "@/lib/google/docs";
import { isSafeId } from "@/lib/page/types";

/**
 * Google Sheets + Drive helpers for data tables (#320). Calls use `drive.file`
 * only. Errors use the `... failed (429)` shape so quota retries fire.
 */

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
export const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet";

async function authorized(url: string, token: string, init: { method?: string; body?: string } = {}): Promise<Response> {
  return fetch(url, {
    method: init.method ?? "GET",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body,
  });
}

function assertFileId(fileId: string): void {
  if (!isSafeId(fileId) || !FOLDER_ID.test(fileId)) throw new Error("Sheets read failed (400)");
}

export type SpreadsheetTab = {
  sheetId: number;
  title: string;
  hidden: boolean;
  hiddenRows: number[];
  hiddenCols: number[];
};

export type SpreadsheetMeta = {
  spreadsheetId: string;
  tabs: SpreadsheetTab[];
};

export async function createSpreadsheet(
  token: string,
  input: { name: string; parentId: string; appProperties: Record<string, string> },
): Promise<{ id: string }> {
  if (!FOLDER_ID.test(input.parentId)) throw new Error("Drive write failed (400)");
  const name = input.name.trim().slice(0, 200) || "Data table";
  const res = await authorized(`${DRIVE}?fields=id`, token, {
    method: "POST",
    body: JSON.stringify({
      name,
      mimeType: SPREADSHEET_MIME,
      parents: [input.parentId],
      appProperties: input.appProperties,
    }),
  });
  if (!res.ok) throw new Error(`Drive write failed (${res.status})`);
  const json = (await res.json()) as { id?: string };
  if (!json.id) throw new Error("Drive write failed (500)");
  return { id: json.id };
}

export async function copySpreadsheet(
  token: string,
  fileId: string,
  input: { name: string; parentId: string; appProperties: Record<string, string> },
): Promise<{ id: string }> {
  assertFileId(fileId);
  if (!FOLDER_ID.test(input.parentId)) throw new Error("Drive write failed (400)");
  const res = await authorized(`${DRIVE}/${encodeURIComponent(fileId)}/copy?fields=id`, token, {
    method: "POST",
    body: JSON.stringify({
      name: input.name.trim().slice(0, 200) || "Data table",
      parents: [input.parentId],
      appProperties: input.appProperties,
    }),
  });
  if (!res.ok) throw new Error(`Drive write failed (${res.status})`);
  const json = (await res.json()) as { id?: string };
  if (!json.id) throw new Error("Drive write failed (500)");
  return { id: json.id };
}

export async function trashSpreadsheet(token: string, fileId: string): Promise<void> {
  assertFileId(fileId);
  const res = await authorized(`${DRIVE}/${encodeURIComponent(fileId)}?fields=id`, token, {
    method: "PATCH",
    body: JSON.stringify({ trashed: true }),
  });
  if (!res.ok && res.status !== 404) throw new Error(`Drive write failed (${res.status})`);
}

export async function getSpreadsheet(token: string, fileId: string): Promise<SpreadsheetMeta> {
  assertFileId(fileId);
  const fields = "spreadsheetId,sheets(properties(sheetId,title,hidden),data(rowMetadata(hiddenByUser,hiddenByFilter),columnMetadata(hiddenByUser)))";
  const res = await authorized(`${SHEETS}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}`, token);
  if (!res.ok) throw new Error(`Sheets read failed (${res.status})`);
  const json = (await res.json()) as {
    spreadsheetId?: string;
    sheets?: {
      properties?: { sheetId?: number; title?: string; hidden?: boolean };
      data?: { rowMetadata?: { hiddenByUser?: boolean; hiddenByFilter?: boolean }[]; columnMetadata?: { hiddenByUser?: boolean }[] }[];
    }[];
  };
  const tabs: SpreadsheetTab[] = (json.sheets ?? []).flatMap((sheet) => {
    const title = sheet.properties?.title;
    if (!title) return [];
    const data = sheet.data?.[0];
    const hiddenRows = (data?.rowMetadata ?? []).flatMap((row, index) => (row.hiddenByUser || row.hiddenByFilter ? [index] : []));
    const hiddenCols = (data?.columnMetadata ?? []).flatMap((col, index) => (col.hiddenByUser ? [index] : []));
    return [{ sheetId: sheet.properties?.sheetId ?? 0, title, hidden: sheet.properties?.hidden === true, hiddenRows, hiddenCols }];
  });
  return { spreadsheetId: json.spreadsheetId ?? fileId, tabs };
}

export async function getSheetValues(token: string, fileId: string, range: string): Promise<string[][]> {
  assertFileId(fileId);
  const res = await authorized(
    `${SHEETS}/${encodeURIComponent(fileId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
    token,
  );
  if (!res.ok) throw new Error(`Sheets read failed (${res.status})`);
  const json = (await res.json()) as { values?: unknown[][] };
  return (json.values ?? []).map((row) => row.map((cell) => (cell == null ? "" : String(cell))));
}

export async function batchGetSheetValues(
  token: string,
  requests: { fileId: string; range: string }[],
): Promise<string[][][]> {
  if (requests.length === 0) return [];
  // One spreadsheet per data table; group by file so batchGet stays valid.
  const byFile = new Map<string, string[]>();
  for (const request of requests) {
    assertFileId(request.fileId);
    const list = byFile.get(request.fileId) ?? [];
    list.push(request.range);
    byFile.set(request.fileId, list);
  }
  const out: string[][][] = [];
  for (const [fileId, ranges] of byFile) {
    const params = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE" });
    for (const range of ranges) params.append("ranges", range);
    const res = await authorized(`${SHEETS}/${encodeURIComponent(fileId)}/values:batchGet?${params}`, token);
    if (!res.ok) throw new Error(`Sheets read failed (${res.status})`);
    const json = (await res.json()) as { valueRanges?: { values?: unknown[][] }[] };
    for (const range of json.valueRanges ?? []) {
      out.push((range.values ?? []).map((row) => row.map((cell) => (cell == null ? "" : String(cell)))));
    }
  }
  return out;
}

export async function updateSheetValues(token: string, fileId: string, range: string, values: string[][]): Promise<void> {
  assertFileId(fileId);
  const res = await authorized(
    `${SHEETS}/${encodeURIComponent(fileId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    token,
    { method: "PUT", body: JSON.stringify({ range, majorDimension: "ROWS", values }) },
  );
  if (!res.ok) throw new Error(`Sheets write failed (${res.status})`);
}

export async function batchUpdateSpreadsheet(token: string, fileId: string, requests: object[]): Promise<void> {
  assertFileId(fileId);
  const res = await authorized(`${SHEETS}/${encodeURIComponent(fileId)}:batchUpdate`, token, {
    method: "POST",
    body: JSON.stringify({ requests }),
  });
  if (!res.ok) throw new Error(`Sheets write failed (${res.status})`);
}
