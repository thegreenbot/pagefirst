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

export async function createDocument(token: string, title: string, folderId?: string): Promise<DocsDocument> {
  if (folderId) return createDocumentInFolder(token, title, folderId);
  const res = await authorized("https://docs.googleapis.com/v1/documents", token, {
    method: "POST",
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`Docs write failed (${res.status})`);
  return (await res.json()) as DocsDocument;
}

/** Creates a Google Doc inside `folderId` so a site's new pages land in its bound root (#439). */
export async function createDocumentInFolder(token: string, title: string, folderId: string): Promise<DocsDocument> {
  if (!FOLDER_ID.test(folderId)) throw new Error("Invalid folder");
  const res = await authorized("https://www.googleapis.com/drive/v3/files?fields=id", token, {
    method: "POST",
    body: JSON.stringify({ name: title, mimeType: "application/vnd.google-apps.document", parents: [folderId] }),
  });
  if (!res.ok) throw new Error(`Drive write failed (${res.status})`);
  const json = (await res.json()) as { id?: string };
  if (!json.id) throw new Error("Drive write failed (500)");
  return fetchDocument(token, json.id);
}

export const FOLDER_ID = /^[\w-]{10,128}$/;

/** Cap on folders walked under a site root, matching `folderNames` (#439). */
export const FOLDER_TREE_CAP = 25;

export const FOLDER_MIME = "application/vnd.google-apps.folder";

export type DriveFileMeta = { id: string; name: string; mimeType: string; trashed: boolean };

/** Drive folder metadata used by the managed asset-folder seam (#319). */
export type DriveFolderMeta = {
  id: string;
  name: string;
  mimeType: string;
  trashed: boolean;
  parents: string[];
  appProperties: Record<string, string>;
};

const APP_PROPERTY_TOKEN = /^[\w.-]{1,128}$/;

function driveQueryLiteral(value: string): string {
  if (!APP_PROPERTY_TOKEN.test(value)) throw new Error("Invalid folder");
  return value;
}

function asAppProperties(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

function folderMetaFromJson(json: {
  id?: string;
  name?: string;
  mimeType?: string;
  trashed?: boolean;
  parents?: string[];
  appProperties?: unknown;
}): DriveFolderMeta | null {
  if (!json.id || !FOLDER_ID.test(json.id)) return null;
  return {
    id: json.id,
    name: json.name ?? "",
    mimeType: json.mimeType ?? "",
    trashed: json.trashed === true,
    parents: Array.isArray(json.parents) ? json.parents.filter((id) => FOLDER_ID.test(id)) : [],
    appProperties: asAppProperties(json.appProperties),
  };
}

/** Drive metadata for a picked file or folder. Throws with the HTTP status on 403/404. */
export async function getDriveFile(token: string, fileId: string): Promise<DriveFileMeta> {
  if (!FOLDER_ID.test(fileId)) throw new Error("Invalid folder");
  const res = await authorized(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id%2Cname%2CmimeType%2Ctrashed`,
    token,
  );
  if (!res.ok) throw new Error(`Drive read failed (${res.status})`);
  const json = (await res.json()) as { id?: string; name?: string; mimeType?: string; trashed?: boolean };
  if (!json.id) throw new Error("Drive read failed (404)");
  return { id: json.id, name: json.name ?? "", mimeType: json.mimeType ?? "", trashed: json.trashed === true };
}

/**
 * Drive folder metadata including parents and appProperties. Throws with the
 * HTTP status on 403/404 so callers can distinguish a missing drive.file grant.
 */
export async function getDriveFolder(token: string, folderId: string): Promise<DriveFolderMeta> {
  if (!FOLDER_ID.test(folderId)) throw new Error("Invalid folder");
  const res = await authorized(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id%2Cname%2CmimeType%2Ctrashed%2Cparents%2CappProperties`,
    token,
  );
  if (!res.ok) throw new Error(`Drive read failed (${res.status})`);
  const meta = folderMetaFromJson((await res.json()) as Parameters<typeof folderMetaFromJson>[0]);
  if (!meta) throw new Error("Drive read failed (404)");
  return meta;
}

/**
 * Folders under `parentId` whose private appProperties match every given pair.
 * Includes trashed folders so callers can skip them. Values are restricted to
 * Drive-safe tokens so they cannot break out of the query.
 */
export async function findDriveFoldersByAppProperties(
  token: string,
  props: Record<string, string>,
  parentId: string,
): Promise<DriveFolderMeta[]> {
  if (!FOLDER_ID.test(parentId)) return [];
  const clauses = Object.entries(props).map(
    ([key, value]) => `appProperties has { key='${driveQueryLiteral(key)}' and value='${driveQueryLiteral(value)}' }`,
  );
  if (clauses.length === 0) return [];
  const q = `mimeType='${FOLDER_MIME}' and '${parentId}' in parents and ${clauses.join(" and ")}`;
  const files: DriveFolderMeta[] = [];
  let pageToken = "";
  for (let i = 0; i < 5; i++) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken%2Cfiles(id%2Cname%2CmimeType%2Ctrashed%2Cparents%2CappProperties)&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      token,
    );
    if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
    const json = (await res.json()) as { files?: Parameters<typeof folderMetaFromJson>[0][]; nextPageToken?: string };
    for (const file of json.files ?? []) {
      const meta = folderMetaFromJson(file);
      if (meta) files.push(meta);
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return files;
}

/** Creates a Drive folder inside `parentId` with private appProperties (#319). */
export async function createDriveFolder(
  token: string,
  input: { name: string; parentId: string; appProperties: Record<string, string> },
): Promise<DriveFolderMeta> {
  if (!FOLDER_ID.test(input.parentId)) throw new Error("Invalid folder");
  const name = input.name.trim().slice(0, 200) || "Pagefirst Assets";
  const res = await authorized(
    "https://www.googleapis.com/drive/v3/files?fields=id%2Cname%2CmimeType%2Ctrashed%2Cparents%2CappProperties",
    token,
    {
      method: "POST",
      body: JSON.stringify({
        name,
        mimeType: FOLDER_MIME,
        parents: [input.parentId],
        appProperties: input.appProperties,
      }),
    },
  );
  if (!res.ok) throw new Error(`Drive write failed (${res.status})`);
  const meta = folderMetaFromJson((await res.json()) as Parameters<typeof folderMetaFromJson>[0]);
  if (!meta) throw new Error("Drive write failed (500)");
  return meta;
}

/** Immediate child folders of `parentId` that are not in the trash. */
export async function listChildFolders(token: string, parentId: string): Promise<{ id: string; name: string }[]> {
  if (!FOLDER_ID.test(parentId)) return [];
  const q = `mimeType='${FOLDER_MIME}' and '${parentId}' in parents and trashed = false`;
  const files: { id?: string; name?: string }[] = [];
  let pageToken = "";
  for (let i = 0; i < 5; i++) {
    const res = await authorized(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken%2Cfiles(id%2Cname)&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      token,
    );
    if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
    const json = (await res.json()) as { files?: typeof files; nextPageToken?: string };
    files.push(...(json.files ?? []));
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return files.flatMap((file) => (file.id && FOLDER_ID.test(file.id) ? [{ id: file.id, name: file.name ?? "" }] : []));
}

/**
 * Bounded BFS of folders under `rootId`, including the root. Stops at
 * `FOLDER_TREE_CAP` so listing a site cannot fan out across Drive (#439).
 */
export async function listFolderTree(
  token: string,
  rootId: string,
): Promise<{ folderIds: string[]; folders: Record<string, FolderInfo> }> {
  if (!FOLDER_ID.test(rootId)) return { folderIds: [], folders: {} };
  const root = await getDriveFile(token, rootId);
  if (root.trashed || root.mimeType !== FOLDER_MIME) throw new Error("Drive read failed (404)");
  const folderIds = [rootId];
  const folders: Record<string, FolderInfo> = { [rootId]: { name: root.name || "Site folder" } };
  const queue = [rootId];
  while (queue.length && folderIds.length < FOLDER_TREE_CAP) {
    const parent = queue.shift()!;
    let children: { id: string; name: string }[];
    try {
      children = await listChildFolders(token, parent);
    } catch {
      continue;
    }
    for (const child of children) {
      if (folderIds.length >= FOLDER_TREE_CAP) break;
      if (folders[child.id]) continue;
      folderIds.push(child.id);
      folders[child.id] = { name: child.name || "Folder", parent };
      queue.push(child.id);
    }
  }
  return { folderIds, folders };
}

/** Docs the user can see. With `folderIds`, only Docs directly inside one of those folders. Trashed Docs are omitted. */
export async function listDocuments(token: string, folderIds?: readonly string[]): Promise<{ id: string; name: string; modifiedTime?: string; parents?: string[] }[]> {
  let q = "mimeType='application/vnd.google-apps.document' and trashed = false";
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
