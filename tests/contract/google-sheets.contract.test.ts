import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { googleScopes } from "@/lib/google/oauth";

const drive = "https://www.googleapis.com/drive/v3/files";
const sheets = "https://sheets.googleapis.com/v4/spreadsheets";
const folderMime = "application/vnd.google-apps.folder";
const spreadsheetMime = "application/vnd.google-apps.spreadsheet";
const driveFile = "https://www.googleapis.com/auth/drive.file";
const allowedScopes = new Set([
  ...googleScopes(),
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
]);

async function sheetsSpikeToken(): Promise<string> {
  const clientId = process.env.TEST_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.TEST_GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.TEST_GOOGLE_SHEETS_REFRESH_TOKEN;
  assert.ok(clientId && clientSecret && refreshToken, "The Sheets spike needs a separate identity + drive.file refresh token");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(response.ok, `Token refresh returned HTTP ${response.status}`);
  // Never include the response or bearer in output.
  const { access_token: token, scope } = await response.json() as { access_token?: string; scope?: string };
  assert.ok(token, "Token refresh must return an access token");
  const granted = new Set(scope?.split(/\s+/).filter(Boolean));
  assert.ok(granted.has(driveFile), "Token refresh must show an actual drive.file grant");
  assert.ok([...granted].every((value) => allowedScopes.has(value)), "Token has scopes outside identity + drive.file");
  return token;
}

function request(token: string, url: string, method: string, body?: object): Promise<Response> {
  return fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}

async function json<T>(token: string, action: string, url: string, method = "GET", body?: object): Promise<T> {
  const response = await request(token, url, method, body);
  assert.ok(response.ok, `${action} returned HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

async function createDriveFile(token: string, name: string, mimeType: string, parent?: string): Promise<string> {
  const { id } = await json<{ id?: string }>(token, `Create ${mimeType}`, `${drive}?fields=id`, "POST", {
    name,
    mimeType,
    ...(parent && { parents: [parent] }),
  });
  assert.ok(id, "Drive must return the new file ID");
  return id;
}

async function removeDriveFile(token: string, id: string): Promise<void> {
  const response = await request(token, `${drive}/${encodeURIComponent(id)}`, "DELETE");
  assert.ok(response.ok || response.status === 404, `Drive cleanup returned HTTP ${response.status}`);
}

test("Google Drive and Sheets lifecycle with drive.file", {
  skip: process.env.TEST_GOOGLE_SHEETS_SPIKE === "true" ? false : "opt-in staging spike",
  timeout: 180_000,
}, async (t) => {
  const token = await sheetsSpikeToken();
  const name = `Pagefirst Sheets contract ${randomUUID()}`;
  const folderId = await createDriveFile(token, name, folderMime);
  const created: string[] = [];
  t.after(async () => {
    const children = await Promise.allSettled(created.map((id) => removeDriveFile(token, id)));
    await removeDriveFile(token, folderId);
    const failures = children.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) throw new AggregateError(failures, "One or more Drive test files could not be deleted directly");
  });

  const sheetId = await createDriveFile(token, name, spreadsheetMime, folderId);
  created.push(sheetId);
  const spreadsheet = `${sheets}/${encodeURIComponent(sheetId)}`;
  const sheetFile = `${drive}/${encodeURIComponent(sheetId)}`;
  const workbook = await json<{ sheets?: { properties?: { title?: string } }[] }>(
    token, "List workbook tabs", `${spreadsheet}?fields=sheets(properties(title))`,
  );
  const tab = workbook.sheets?.[0]?.properties?.title;
  assert.ok(tab, "A new spreadsheet must contain a tab");
  const range = `'${tab.replaceAll("'", "''")}'!A1:D1`;
  const values = [["=1+2", "+4", "-3", "@literal"]];
  const valuesPath = (id: string) => `${sheets}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`;

  await json(token, "Write raw cells", `${valuesPath(sheetId)}?valueInputOption=RAW`, "PUT", { values });
  const readValues = (id: string) => json<{ values?: string[][] }>(
    token, "Read formatted cells", `${valuesPath(id)}?valueRenderOption=FORMATTED_VALUE`,
  );
  assert.deepEqual((await readValues(sheetId)).values, values);

  type Cell = { userEnteredValue?: { stringValue?: string; formulaValue?: string } };
  const gridQuery = new URLSearchParams({
    ranges: range,
    fields: "sheets(data(rowData(values(userEnteredValue))))",
  });
  const entered = await json<{ sheets?: { data?: { rowData?: { values?: Cell[] }[] }[] }[] }>(
    token, "Read entered cell types", `${spreadsheet}?${gridQuery}`,
  );
  assert.deepEqual(
    entered.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values?.map((cell) => cell.userEnteredValue),
    values[0].map((stringValue) => ({ stringValue })),
    "All four inputs must be stored as strings",
  );

  const metadata = await json<{ modifiedTime?: string; version?: string; parents?: string[] }>(
    token, "Read Drive metadata", `${sheetFile}?fields=modifiedTime,version,parents`,
  );
  assert.deepEqual(metadata.parents, [folderId]);
  assert.ok(metadata.modifiedTime && Number.isFinite(Date.parse(metadata.modifiedTime)), "Drive must return modifiedTime");
  assert.match(metadata.version ?? "", /^\d+$/, "Drive must return a version");

  const { id: copyId } = await json<{ id?: string }>(token, "Copy the Sheet", `${sheetFile}/copy?fields=id`, "POST", {
    name: `${name} copy`,
    parents: [folderId],
  });
  assert.ok(copyId && copyId !== sheetId, "Drive copy must produce a distinct file");
  created.push(copyId);
  assert.deepEqual((await readValues(copyId)).values, values);
});
