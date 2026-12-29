// Preloaded into the Next server under test (NODE_OPTIONS=--import). Answers
// Google OAuth, Docs and Drive calls in-process so route handlers can be
// exercised end to end without a network or a Google account.
//
// Behaviour is keyed on inputs, so tests stay independent:
// - token endpoint: code "good" succeeds (with a refresh token), refresh grants with it succeed, "fail" returns 400, "empty" returns no token.
// - Docs: "missing" is 404, "boom" is 500, any other id is a document at revision "rev-2".
// - userinfo: sub "fake-sub", verified email "Author@Example.com".
// - Every Docs or Drive call must carry "Bearer fake-token", or it gets 401.

export const FAKE_TOKEN = "fake-token";
export const FAKE_REFRESH = "fake-refresh-token";
const realFetch = globalThis.fetch;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function bearer(init, input) {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  return headers.get("authorization");
}

async function bodyText(init, input) {
  if (init?.body !== undefined) return String(init.body);
  if (input instanceof Request) return input.text();
  return "";
}

function emptyCell(start) {
  return { content: [{ startIndex: start, endIndex: start + 1, paragraph: { elements: [{ startIndex: start, endIndex: start + 1, textRun: { content: "\n" } }] } }] };
}

function fakeTable(start, rows, columns) {
  const tableRows = [];
  let pos = start + 1;
  for (let r = 0; r < rows; r += 1) {
    const tableCells = [];
    for (let c = 0; c < columns; c += 1) {
      tableCells.push(emptyCell(pos));
      pos += 2;
    }
    tableRows.push({ tableCells });
  }
  return { startIndex: start, endIndex: pos, table: { rows: tableRows } };
}

function liveDoc(id, title = "Live doc", sections = 1, namedRanges = undefined, tables = []) {
  const content = [{ endIndex: 1, sectionBreak: { sectionStyle: {} } }];
  let pos = 1;
  for (let i = 0; i < sections; i += 1) {
    if (i > 0) {
      content.push({
        startIndex: pos,
        endIndex: pos + 4,
        paragraph: { elements: [{ startIndex: pos, endIndex: pos + 4, textRun: { content: "---\n" } }], paragraphStyle: { namedStyleType: "NORMAL_TEXT" } },
      });
      pos += 4;
    }
    content.push({
      startIndex: pos,
      endIndex: pos + 1,
      paragraph: { elements: [{ startIndex: pos, endIndex: pos + 1, textRun: { content: "\n" } }], paragraphStyle: { namedStyleType: "NORMAL_TEXT" } },
    });
    pos += 1;
  }
  for (const table of tables) {
    const built = fakeTable(pos, table.rows, table.columns);
    content.push(built);
    pos = built.endIndex;
    content.push({
      startIndex: pos,
      endIndex: pos + 1,
      paragraph: { elements: [{ startIndex: pos, endIndex: pos + 1, textRun: { content: "\n" } }], paragraphStyle: { namedStyleType: "NORMAL_TEXT" } },
    });
    pos += 1;
  }
  return { documentId: id, title, revisionId: "rev-2", body: { content }, ...(namedRanges ? { namedRanges } : {}) };
}

let createdSeq = 0;
/** @type {Map<string, { title: string, parent: string | null, sections: number, tables: { rows: number, columns: number }[], namedRanges: Record<string, { name: string, namedRanges: { ranges: { startIndex: number, endIndex: number }[] }[] }> }>} */
const createdDocs = new Map();
/** @type {Map<string, { name: string, parent: string | null, appProperties: Record<string, string>, trashed: boolean }>} */
const createdFolders = new Map();
/** @type {Map<string, { name: string, parent: string | null, appProperties: Record<string, string>, trashed: boolean, values: string[][], modifiedTime: string }>} */
const createdSheets = new Map();

globalThis.fetch = async function fakeGoogleFetch(input, init) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

  if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(await bodyText(init, input));
    if (form.get("client_secret") !== process.env.GOOGLE_CLIENT_SECRET) {
      return json({ error: "invalid_client" }, 401);
    }
    if (form.get("grant_type") === "refresh_token") {
      if (form.get("refresh_token") === FAKE_REFRESH) return json({ access_token: FAKE_TOKEN, expires_in: 3600 });
      return json({ error: "invalid_grant" }, 400);
    }
    if (!form.get("code_verifier")) return json({ error: "invalid_grant" }, 400);
    const code = form.get("code");
    if (code === "good") {
      return json({ access_token: FAKE_TOKEN, refresh_token: FAKE_REFRESH, expires_in: 3600, scope: "openid email drive.file" });
    }
    if (code === "empty") return json({});
    return json({ error: "invalid_grant" }, 400);
  }

  if (url.host === "oauth2.googleapis.com" && url.pathname === "/revoke") {
    return new Response("", { status: 200 });
  }

  if (url.host === "openidconnect.googleapis.com" && url.pathname === "/v1/userinfo") {
    if (bearer(init, input) !== `Bearer ${FAKE_TOKEN}`) return json({ error: "unauthenticated" }, 401);
    return json({ sub: "fake-sub", email: "Author@Example.com", email_verified: true });
  }

  if (url.host === "docs.googleapis.com" || url.host === "www.googleapis.com" || url.host === "sheets.googleapis.com") {
    if (bearer(init, input) !== `Bearer ${FAKE_TOKEN}`) return json({ error: "unauthenticated" }, 401);

    if (url.host === "www.googleapis.com" && url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      if (q.includes("mimeType='application/vnd.google-apps.folder'")) {
        const files = [];
        if (q.includes("'folderSiteRoot01' in parents") && !q.includes("appProperties")) files.push({ id: "folderSiteBlog01", name: "Blog" });
        for (const [id, folder] of createdFolders) {
          if (folder.parent && q.includes(`'${folder.parent}' in parents`)) {
            const props = folder.appProperties ?? {};
            const wantsManaged = q.includes("pagefirstManaged");
            if (wantsManaged && (props.pagefirstManaged !== "1" || (q.includes("pagefirstSiteId") && !q.includes(`value='${props.pagefirstSiteId}'`)))) continue;
            files.push({ id, name: folder.name, mimeType: "application/vnd.google-apps.folder", trashed: folder.trashed, parents: folder.parent ? [folder.parent] : [], appProperties: props });
          }
        }
        return json({ files });
      }
      if (q.includes("'folderSiteRoot01' in parents") || q.includes("'folderSiteBlog01' in parents")) {
        const files = [];
        if (q.includes("'folderSiteRoot01' in parents")) files.push({ id: "doc1", name: "Doc one", parents: ["folderSiteRoot01"] });
        if (q.includes("'folderSiteBlog01' in parents")) files.push({ id: "docBlog0001", name: "Blog post", parents: ["folderSiteBlog01"] });
        for (const [id, doc] of createdDocs) {
          if (doc.parent && q.includes(`'${doc.parent}' in parents`)) files.push({ id, name: doc.title, parents: [doc.parent] });
        }
        return json({ files });
      }
      return json({ files: [{ id: "doc1", name: "Doc one" }] });
    }

    if (url.host === "www.googleapis.com" && url.pathname === "/drive/v3/files" && method === "POST") {
      const body = JSON.parse((await bodyText(init, input)) || "{}");
      createdSeq += 1;
      if (body.mimeType === "application/vnd.google-apps.spreadsheet") {
        const id = `sheet${String(createdSeq).padStart(10, "0")}`;
        const parent = body.parents?.[0] ?? null;
        const appProperties = body.appProperties && typeof body.appProperties === "object" ? body.appProperties : {};
        createdSheets.set(id, { name: typeof body.name === "string" ? body.name : "Sheet", parent, appProperties, trashed: false, values: [], modifiedTime: new Date().toISOString() });
        return json({ id });
      }
      if (body.mimeType === "application/vnd.google-apps.folder") {
        const id = `createdfolder${String(createdSeq).padStart(4, "0")}`;
        const parent = body.parents?.[0] ?? null;
        const appProperties = body.appProperties && typeof body.appProperties === "object" ? body.appProperties : {};
        createdFolders.set(id, { name: typeof body.name === "string" ? body.name : "Folder", parent, appProperties, trashed: false });
        return json({ id, name: typeof body.name === "string" ? body.name : "Folder", mimeType: "application/vnd.google-apps.folder", trashed: false, parents: parent ? [parent] : [], appProperties });
      }
      const id = createdSeq === 1 ? "createdinfolder" : `created${String(createdSeq).padStart(8, "0")}`;
      createdDocs.set(id, { title: typeof body.name === "string" ? body.name : "Untitled", parent: body.parents?.[0] ?? null, sections: 1, tables: [], namedRanges: {} });
      return json({ id });
    }

    const driveFile = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (url.host === "www.googleapis.com" && driveFile && method === "GET") {
      const id = decodeURIComponent(driveFile[1]);
      if (id === "folderSiteRoot01") return json({ id, name: "Site root", mimeType: "application/vnd.google-apps.folder", trashed: false, parents: [], appProperties: {} });
      if (id === "folderSiteBlog01") return json({ id, name: "Blog", mimeType: "application/vnd.google-apps.folder", trashed: false, parents: ["folderSiteRoot01"], appProperties: {} });
      if (id === "folderMissing01") return json({ error: "not found" }, 404);
      if (id === "folderNoAccess1") return json({ error: "forbidden" }, 403);
      if (id === "notAFolder01") return json({ id, name: "Doc one", mimeType: "application/vnd.google-apps.document", trashed: false });
      if (id === "trashedFolder1") return json({ id, name: "Trash", mimeType: "application/vnd.google-apps.folder", trashed: true });
      const createdSheet = createdSheets.get(id);
      if (createdSheet) {
        return json({ id, name: createdSheet.name, mimeType: "application/vnd.google-apps.spreadsheet", trashed: createdSheet.trashed, parents: createdSheet.parent ? [createdSheet.parent] : [], appProperties: createdSheet.appProperties, modifiedTime: createdSheet.modifiedTime });
      }
      const createdFolder = createdFolders.get(id);
      if (createdFolder) {
        if (createdFolder.trashed) return json({ id, name: createdFolder.name, mimeType: "application/vnd.google-apps.folder", trashed: true, parents: createdFolder.parent ? [createdFolder.parent] : [], appProperties: createdFolder.appProperties });
        return json({ id, name: createdFolder.name, mimeType: "application/vnd.google-apps.folder", trashed: false, parents: createdFolder.parent ? [createdFolder.parent] : [], appProperties: createdFolder.appProperties });
      }
      if (id === "managedHidden01") return json({ error: "forbidden" }, 403);
      return json({ id, parents: ["folderSiteRoot01"], name: "Doc one", mimeType: "application/vnd.google-apps.document", trashed: false });
    }

    if (url.host === "www.googleapis.com" && driveFile && method === "PATCH") {
      const id = decodeURIComponent(driveFile[1]);
      const sheet = createdSheets.get(id);
      if (sheet) {
        const body = JSON.parse((await bodyText(init, input)) || "{}");
        if (body.trashed === true) sheet.trashed = true;
      }
      return json({ id });
    }

    const driveCopy = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/copy$/);
    if (url.host === "www.googleapis.com" && driveCopy && method === "POST") {
      const source = createdSheets.get(decodeURIComponent(driveCopy[1]));
      if (!source) return json({ error: "not found" }, 404);
      createdSeq += 1;
      const id = `sheet${String(createdSeq).padStart(10, "0")}`;
      const body = JSON.parse((await bodyText(init, input)) || "{}");
      createdSheets.set(id, { ...source, name: typeof body.name === "string" ? body.name : source.name, parent: body.parents?.[0] ?? source.parent, appProperties: body.appProperties ?? source.appProperties, values: source.values.map((row) => [...row]), modifiedTime: new Date().toISOString(), trashed: false });
      return json({ id });
    }

    if (url.host === "sheets.googleapis.com") {
      if (bearer(init, input) !== `Bearer ${FAKE_TOKEN}`) return json({ error: "unauthenticated" }, 401);
      const batch = url.pathname.match(/^\/v4\/spreadsheets\/([^/]+)\/values:batchGet$/);
      if (batch && method === "GET") {
        const sheet = createdSheets.get(decodeURIComponent(batch[1]));
        if (!sheet || sheet.trashed) return json({ error: "not found" }, 404);
        return json({ valueRanges: [{ values: sheet.values }] });
      }
      const values = url.pathname.match(/^\/v4\/spreadsheets\/([^/]+)\/values\/(.+)$/);
      if (values && method === "GET") {
        const sheet = createdSheets.get(decodeURIComponent(values[1]));
        if (!sheet || sheet.trashed) return json({ error: "not found" }, 404);
        return json({ values: sheet.values });
      }
      if (values && method === "PUT") {
        const sheet = createdSheets.get(decodeURIComponent(values[1]));
        if (!sheet || sheet.trashed) return json({ error: "not found" }, 404);
        const body = JSON.parse((await bodyText(init, input)) || "{}");
        sheet.values = Array.isArray(body.values) ? body.values : [];
        sheet.modifiedTime = new Date().toISOString();
        return json({ updatedCells: sheet.values.flat().length });
      }
      const book = url.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)$/);
      if (book && method === "GET") {
        const sheet = createdSheets.get(decodeURIComponent(book[1]));
        if (!sheet || sheet.trashed) return json({ error: "not found" }, 404);
        return json({ spreadsheetId: decodeURIComponent(book[1]), sheets: [{ properties: { sheetId: 0, title: "Sheet1", hidden: false }, data: [{ rowMetadata: [], columnMetadata: [] }] }] });
      }
    }

    const match = url.pathname.match(/^\/v1\/documents(?:\/([^/:]+))?(:batchUpdate)?$/);
    if (match) {
      const id = match[1] ? decodeURIComponent(match[1]) : undefined;
      if (id === "missing") return json({ error: "not found" }, 404);
      if (id === "boom") return json({ error: "backend" }, 500);
      if (!id && method === "POST") return json(liveDoc("created"));
      if (id && match[2]) {
        const created = createdDocs.get(id);
        if (created) {
          const payload = JSON.parse((await bodyText(init, input)) || "{}");
          for (const request of payload.requests ?? []) {
            if (typeof request.insertText?.text === "string" && request.insertText.text.includes("---")) created.sections += 1;
            const named = request.createNamedRange;
            if (named?.name && named.range) {
              created.namedRanges[named.name] = { name: named.name, namedRanges: [{ ranges: [named.range] }] };
            }
            if (request.insertTable) {
              created.tables.push({
                rows: Number(request.insertTable.rows) || 2,
                columns: Number(request.insertTable.columns) || 1,
              });
            }
          }
        }
        return json({ replies: [] });
      }
      if (id) {
        const created = createdDocs.get(id);
        return json(liveDoc(id, created?.title ?? "Live doc", created?.sections ?? 1, created?.namedRanges, created?.tables ?? []));
      }
    }
    return json({ error: "unexpected Google call in test" }, 500);
  }

  // R2 object writes (#94): accepted when they carry the bucket token "fake-r2-token".
  if (url.host === "api.cloudflare.com" && /\/r2\/buckets\/[^/]+\/objects\//.test(url.pathname)) {
    if (bearer(init, input) !== "Bearer fake-r2-token") return json({ success: false }, 403);
    return json({ success: true });
  }

  if (url.hostname === "cloudflare.com" || url.hostname.endsWith(".cloudflare.com")) {
    return json({ success: false, errors: [{ message: "no network in tests" }] }, 500);
  }

  return realFetch(input, init);
};
