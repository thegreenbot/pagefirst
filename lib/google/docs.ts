import type { DocsDocument } from "@/lib/page/types";

async function authorized(
  url: string,
  token: string,
  init: { method?: string; body?: string } = {},
): Promise<Response> {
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

type RawElement = {
  table?: { rows?: unknown; tableRows?: { tableCells?: { content?: RawElement[] }[] }[] };
};

/**
 * The Docs API sends a table's rows as `tableRows` (its `rows` is a row count). The page
 * model reads `rows` as the array, so the rows are copied there, nested tables included.
 */
export function normalizeTables(elements: RawElement[] | undefined): void {
  for (const el of elements ?? []) {
    const table = el.table;
    if (!table || !Array.isArray(table.tableRows)) continue;
    table.rows = table.tableRows;
    for (const row of table.tableRows) {
      for (const cell of row.tableCells ?? []) normalizeTables(cell.content);
    }
  }
}

export async function fetchDocument(token: string, fileId: string): Promise<DocsDocument> {
  const res = await authorized(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(fileId)}`,
    token,
  );
  if (!res.ok) throw new Error(`Docs read failed (${res.status})`);
  const doc = (await res.json()) as DocsDocument;
  normalizeTables(doc.body?.content as RawElement[] | undefined);
  return doc;
}

export async function batchUpdate(
  token: string,
  fileId: string,
  requests: object[],
): Promise<void> {
  const res = await authorized(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(fileId)}:batchUpdate`,
    token,
    { method: "POST", body: JSON.stringify({ requests }) },
  );
  if (!res.ok) throw new Error(`Docs write failed (${res.status})`);
}

export async function createDocument(token: string, title: string): Promise<DocsDocument> {
  const res = await authorized("https://docs.googleapis.com/v1/documents", token, {
    method: "POST",
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`Docs write failed (${res.status})`);
  return (await res.json()) as DocsDocument;
}

const FOLDER_ID = /^[\w-]{10,128}$/;

/** Docs the user can see. With `folderIds`, only Docs directly inside one of those folders. */
export async function listDocuments(token: string, folderIds?: readonly string[]): Promise<{ id: string; name: string; modifiedTime?: string; parents?: string[] }[]> {
  let q = "mimeType='application/vnd.google-apps.document'";
  if (folderIds) {
    const safe = folderIds.filter((id) => FOLDER_ID.test(id));
    if (safe.length === 0) return [];
    q += ` and (${safe.map((id) => `'${id}' in parents`).join(" or ")})`;
  }
  // 100 a page, up to 5 pages: a site's whole folder in a few calls, never one call per Doc (#30).
  const files: { id?: string; name?: string; modifiedTime?: string; parents?: string[] }[] = [];
  let pageToken = "";
  for (let i = 0; i < 5; i++) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken%2Cfiles(id%2Cname%2CmodifiedTime%2Cparents)&pageSize=100&orderBy=modifiedTime%20desc${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      token,
    );
    if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
    const json = (await res.json()) as { files?: typeof files; nextPageToken?: string };
    files.push(...(json.files ?? []));
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return files.flatMap((file) =>
    file.id ? [{ id: file.id, name: file.name ?? "", ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}), ...(file.parents?.length ? { parents: file.parents } : {}) }] : [],
  );
}

/** A Drive folder's name and its parent, for the page tree. */
export type FolderInfo = { name: string; parent?: string };

/** Names and parents of Drive folders. A folder that cannot be read is left out, so the tree shows its pages unsectioned. */
export async function folderNames(token: string, folderIds: readonly string[]): Promise<Record<string, FolderInfo>> {
  const safe = [...new Set(folderIds.filter((id) => FOLDER_ID.test(id)))].slice(0, 25);
  const found = await Promise.all(
    safe.map(async (id) => {
      const res = await authorized(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name%2Cparents`, token).catch(() => null);
      if (!res?.ok) return null;
      const json = (await res.json()) as { name?: string; parents?: string[] };
      return json.name ? ([id, { name: json.name, ...(json.parents?.[0] ? { parent: json.parents[0] } : {}) }] as const) : null;
    }),
  );
  return Object.fromEntries(found.flatMap((entry) => (entry ? [entry] : [])));
}

/** Moves a Doc into another Drive folder (#410). Pagefirst paths come from titles, so no URL changes. */
export async function moveFile(token: string, fileId: string, toFolderId: string): Promise<void> {
  if (!FOLDER_ID.test(toFolderId)) throw new Error("Invalid folder");
  const from = await parentsOf(token, fileId);
  if (from.includes(toFolderId) && from.length === 1) return;
  const remove = from.filter((id) => id !== toFolderId);
  const params = new URLSearchParams({ addParents: toFolderId, ...(remove.length ? { removeParents: remove.join(",") } : {}), fields: "id" });
  const res = await authorized(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params}`, token, { method: "PATCH", body: "{}" });
  if (!res.ok) throw new Error(`Drive move failed (${res.status})`);
}

/** The folders a file sits directly in, for site-folder allow-lists. */
export async function parentsOf(token: string, fileId: string): Promise<string[]> {
  const res = await authorized(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=parents`,
    token,
  );
  if (!res.ok) throw new Error(`Drive read failed (${res.status})`);
  const json = (await res.json()) as { parents?: string[] };
  return json.parents ?? [];
}

export type DriveMeta = {
  modifiedTime: string | null;
  /** Who last changed the file, when Drive returns it. */
  lastModifiedBy: { name: string | null; email: string | null } | null;
};

/** A Doc's last-modified time and last editor: one small Drive call, no Docs read. */
export async function driveMeta(token: string, fileId: string): Promise<DriveMeta> {
  const res = await authorized(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=modifiedTime%2ClastModifyingUser(displayName%2CemailAddress)`,
    token,
  );
  if (!res.ok) throw new Error(`Drive read failed (${res.status})`);
  const json = (await res.json()) as { modifiedTime?: string; lastModifyingUser?: { displayName?: string; emailAddress?: string } };
  const who = json.lastModifyingUser;
  return {
    modifiedTime: json.modifiedTime ?? null,
    lastModifiedBy: who ? { name: who.displayName ?? null, email: who.emailAddress ?? null } : null,
  };
}
