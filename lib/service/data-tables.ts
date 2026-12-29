import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { isProviderFileId } from "@/lib/content/ids";
import {
  a1Range,
  emptyGrid,
  gridHash,
  normalizeGrid,
  truncationMessage,
  visibleGrid,
  type DataTableGrid,
} from "@/lib/data-tables/grid";
import {
  DATA_TABLE_BLOCK,
  DATA_TABLE_DEFAULT_COLS,
  DATA_TABLE_DEFAULT_ROWS,
  DATA_TABLE_MAX_COLS,
  DATA_TABLE_MAX_ROWS,
  DATA_TABLE_TAB,
  isDataTableName,
} from "@/lib/data-tables/limits";
import { sheetsClientFor } from "@/lib/google/sheets-client";
import { isSafeId, type Block, type DataTableView, type Page } from "@/lib/page/types";
import { ensureSiteAssetFolder, requireManagedAsset } from "@/lib/service/asset-folder";
import { requireScope, ServiceError, type ServiceContext } from "@/lib/service/context";
import { contentToken, providerFor } from "@/lib/service/provider";
import { toServiceError } from "@/lib/service/upstream";
import {
  deleteBinding,
  getBinding,
  getGrid,
  listBindings,
  listBindingsForFiles,
  putBinding,
  putGrid,
  type DataTableBinding,
} from "@/lib/site/data-table-store";
import { siteForOwner } from "@/lib/site/theme-config";
import { isSiteId } from "@/lib/site/ids";
import { databaseConfigured } from "@/lib/db/client";
import { canAccessSite, requireFeature, siteAllows } from "@/lib/tenant/orgs";
import { gatingEnabled, PlanError } from "@/lib/tenant/plans";
import { redact } from "@/lib/log";
import { devMockMemory } from "@/lib/dev/memory";
import { isDevMockSiteId } from "@/lib/dev/sites";

export type DataTableConflict = {
  code: "conflict";
  message: string;
  editor: DataTableGrid;
  sheet: DataTableGrid;
  modifiedTime: string | null;
};

function sheetUrl(sheetFileId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetFileId)}/edit`;
}

async function siteIdFor(ctx: ServiceContext): Promise<string> {
  const siteId = ctx.siteId ?? (ctx.actor.sub ? await siteForOwner(ctx.actor.sub) : "");
  if (!siteId || !isSiteId(siteId)) throw new ServiceError("invalid", "siteId is required");
  const sub = ctx.actor.sub;
  if (!sub) throw new ServiceError("unauthenticated", "Not signed in");
  if (devMockMemory()) {
    if (!isDevMockSiteId(siteId)) throw new ServiceError("not_found", "Site not found");
    return siteId;
  }
  if (databaseConfigured() && !(await canAccessSite(sub, siteId, "viewer"))) {
    throw new ServiceError("not_found", "Site not found");
  }
  return siteId;
}

async function requireEditor(ctx: ServiceContext, siteId: string): Promise<void> {
  if (databaseConfigured() && ctx.actor.sub && !(await canAccessSite(ctx.actor.sub, siteId, "editor")) && !devMockMemory()) {
    throw new ServiceError("forbidden", "This needs the editor role in the site's organization.");
  }
}

export async function dataTablesAllowed(ctx: ServiceContext): Promise<boolean> {
  if (!gatingEnabled()) return true;
  try {
    const siteId = await siteIdFor(ctx);
    return siteAllows(siteId, "dataTables");
  } catch {
    return false;
  }
}

async function requirePaid(ctx: ServiceContext, siteId: string): Promise<void> {
  if (!gatingEnabled()) return;
  try {
    await requireFeature(siteId, "dataTables");
  } catch (err) {
    if (err instanceof PlanError) throw err;
    throw err;
  }
}

async function assertPage(ctx: ServiceContext, fileId: string): Promise<void> {
  if (!isProviderFileId(ctx.source.provider, fileId) || !isSafeId(fileId)) {
    throw new ServiceError("not_found", "Page not found");
  }
  const { folderIds } = ctx.source;
  if (!folderIds) return;
  const parentsOf = providerFor(ctx).parentsOf;
  if (!parentsOf) throw new ServiceError("not_found", "Page not found");
  const parents = await parentsOf(contentToken(ctx), fileId);
  if (!parents.some((id) => folderIds.includes(id))) throw new ServiceError("not_found", "Page not found");
}

async function assertSheetAccess(ctx: ServiceContext, sheetFileId: string, siteId: string): Promise<void> {
  if (!isSafeId(sheetFileId)) throw new ServiceError("not_found", "Sheet not found");
  await requireManagedAsset(ctx, sheetFileId, siteId);
}

function googleOf(ctx: ServiceContext) {
  const google = sheetsClientFor(ctx);
  if (!google.createSpreadsheet || !google.getSpreadsheet || !google.getSheetValues || !google.updateSheetValues) {
    throw new ServiceError("unsupported", "This content provider cannot use Google Sheets.");
  }
  return google;
}

async function readLiveGrid(
  ctx: ServiceContext,
  binding: DataTableBinding,
): Promise<{ grid: DataTableGrid; modifiedTime: string | null; tabName: string; a1: string }> {
  const token = contentToken(ctx);
  const google = googleOf(ctx);
  const meta = await google.getSpreadsheet!(token, binding.sheetFileId);
  const tab = meta.tabs.find((entry) => entry.title === binding.tabName && !entry.hidden) ?? meta.tabs.find((entry) => !entry.hidden);
  if (!tab) throw new Error("Sheets read failed (404)");
  const range = a1Range(tab.title, Math.max(DATA_TABLE_MAX_ROWS + 5, DATA_TABLE_DEFAULT_ROWS), Math.max(DATA_TABLE_MAX_COLS + 2, DATA_TABLE_DEFAULT_COLS));
  const values = await google.getSheetValues!(token, binding.sheetFileId, range);
  const grid = visibleGrid(
    { tabName: tab.title, hiddenRows: new Set(tab.hiddenRows), hiddenCols: new Set(tab.hiddenCols), values },
    binding.headerRow,
  );
  let modifiedTime: string | null = null;
  try {
    modifiedTime = (await providerFor(ctx).metadata?.(token, binding.sheetFileId))?.modifiedTime ?? null;
  } catch {
    modifiedTime = null;
  }
  const usedRows = Math.max(grid.rows.length, 1);
  const usedCols = Math.max(grid.rows[0]?.length ?? 1, 1);
  return { grid, modifiedTime, tabName: tab.title, a1: a1Range(tab.title, usedRows, usedCols) };
}

async function writeLiveGrid(ctx: ServiceContext, binding: DataTableBinding, grid: DataTableGrid): Promise<string | null> {
  const token = contentToken(ctx);
  const google = googleOf(ctx);
  const range = a1Range(binding.tabName, grid.rows.length, grid.rows[0]?.length ?? 1);
  await google.updateSheetValues!(token, binding.sheetFileId, range, grid.rows);
  try {
    return (await providerFor(ctx).metadata?.(token, binding.sheetFileId))?.modifiedTime ?? new Date().toISOString();
  } catch {
    return new Date().toISOString();
  }
}

function viewFrom(binding: DataTableBinding, grid: DataTableGrid, extra: Partial<DataTableView> = {}): DataTableView {
  return {
    caption: binding.caption,
    headerRow: grid.headerRow,
    rows: grid.rows,
    truncated: grid.truncated,
    sourceRows: grid.sourceRows,
    sourceCols: grid.sourceCols,
    truncationMessage: truncationMessage(grid),
    sheetFileId: binding.sheetFileId,
    sheetUrl: sheetUrl(binding.sheetFileId),
    modifiedTime: binding.lastSyncedModifiedTime,
    gridHash: gridHash(grid),
    unavailable: binding.status === "unavailable",
    changedSincePublish: !!(binding.lastSyncedGridHash && binding.lastPublishedGridHash && binding.lastSyncedGridHash !== binding.lastPublishedGridHash)
      || !!(binding.lastSyncedModifiedTime && binding.lastPublishedModifiedTime && binding.lastSyncedModifiedTime !== binding.lastPublishedModifiedTime),
    ...extra,
  };
}

async function frozenOrEmpty(binding: DataTableBinding): Promise<DataTableGrid> {
  const frozen = (await getGrid(binding.lastSyncedGridHash)) ?? (await getGrid(binding.lastPublishedGridHash));
  if (frozen) return frozen;
  return emptyGrid(binding.headerRow, DATA_TABLE_DEFAULT_ROWS, DATA_TABLE_DEFAULT_COLS);
}

export async function hydratePageDataTables(ctx: ServiceContext, page: Page, options: { live?: boolean } = {}): Promise<{ page: Page; changedInSheet: boolean; allowed: boolean }> {
  const allowed = await dataTablesAllowed(ctx);
  const bindings = await listBindings(page.fileId, ctx.source.provider);
  if (bindings.length === 0) return { page, changedInSheet: false, allowed };
  const byNode = new Map(bindings.map((binding) => [binding.nodeId, binding]));
  let changedInSheet = false;
  const live = options.live !== false;
  const next: Page = {
    ...page,
    sections: await Promise.all(
      page.sections.map(async (section) => ({
        ...section,
        children: await Promise.all(
          section.children.map(async (child) => {
            if (child.kind !== "block" || !isDataTableName(child.name)) return child;
            const binding = byNode.get(child.id);
            if (!binding) {
              return {
                ...child,
                dataTable: {
                  caption: "Data table",
                  headerRow: true,
                  rows: [[""]],
                  truncated: false,
                  sourceRows: 0,
                  sourceCols: 0,
                  unavailable: true,
                  editable: false,
                },
              } satisfies Block;
            }
            let grid = await frozenOrEmpty(binding);
            let unavailable = binding.status === "unavailable";
            if (live && ctx.source.accessToken) {
              try {
                await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);
                const read = await readLiveGrid(ctx, binding);
                grid = read.grid;
                const hash = gridHash(grid);
                if (binding.lastPublishedGridHash && hash !== binding.lastPublishedGridHash) changedInSheet = true;
                if (read.modifiedTime && binding.lastPublishedModifiedTime && read.modifiedTime !== binding.lastPublishedModifiedTime) changedInSheet = true;
                await putGrid(hash, grid);
                await putBinding({
                  ...binding,
                  tabName: read.tabName,
                  a1Range: read.a1,
                  lastSyncedGridHash: hash,
                  lastSyncedModifiedTime: read.modifiedTime,
                  status: "ok",
                });
                unavailable = false;
              } catch {
                unavailable = true;
                await putBinding({ ...binding, status: "unavailable" });
                grid = (await getGrid(binding.lastPublishedGridHash)) ?? grid;
              }
            }
            if (binding.lastPublishedGridHash && gridHash(grid) !== binding.lastPublishedGridHash) changedInSheet = true;
            return {
              ...child,
              dataTable: viewFrom({ ...binding, status: unavailable ? "unavailable" : "ok" }, grid, {
                unavailable,
                editable: allowed,
                changedSincePublish: !!(binding.lastPublishedGridHash && gridHash(grid) !== binding.lastPublishedGridHash),
              }),
            } satisfies Block;
          }),
        ),
      })),
    ),
  };
  return { page: next, changedInSheet, allowed };
}

export async function freezePageDataTables(ctx: ServiceContext, page: Page): Promise<{ page: Page; stamp: string; warning?: string }> {
  const hydrated = await hydratePageDataTables(ctx, page, { live: true });
  const hashes: string[] = [];
  let warning: string | undefined;
  for (const section of hydrated.page.sections) {
    for (const child of section.children) {
      if (child.kind !== "block" || !isDataTableName(child.name) || !child.dataTable) continue;
      const binding = await getBinding(page.fileId, child.id, ctx.source.provider);
      const grid: DataTableGrid = {
        headerRow: child.dataTable.headerRow,
        rows: child.dataTable.rows,
        truncated: child.dataTable.truncated,
        sourceRows: child.dataTable.sourceRows,
        sourceCols: child.dataTable.sourceCols,
      };
      const hash = gridHash(grid);
      hashes.push(`${child.id}:${hash}:${child.dataTable.modifiedTime ?? ""}`);
      await putGrid(hash, grid);
      if (binding) {
        await putBinding({
          ...binding,
          lastPublishedGridHash: hash,
          lastPublishedModifiedTime: child.dataTable.modifiedTime ?? binding.lastSyncedModifiedTime,
          lastSyncedGridHash: hash,
        });
      }
      if (child.dataTable.unavailable) warning = "A linked Sheet is unavailable. The last frozen table was published.";
      if (child.dataTable.truncated) warning = child.dataTable.truncationMessage ?? "A Sheet was truncated to 50 rows × 12 columns.";
    }
  }
  return { page: hydrated.page, stamp: hashes.sort().join("|"), warning };
}

export async function dataTableRenderStamp(fileId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<string> {
  const bindings = await listBindings(fileId, provider);
  return bindings
    .map((binding) => `${binding.nodeId}:${binding.lastSyncedGridHash ?? ""}:${binding.lastSyncedModifiedTime ?? ""}`)
    .sort()
    .join("|");
}

export async function createDataTable(
  ctx: ServiceContext,
  fileId: string,
  input: { nodeId: string; caption?: string; pageTitle?: string },
): Promise<DataTableView> {
  requireScope(ctx, "pages:commit");
  await assertPage(ctx, fileId);
  if (!isSafeId(input.nodeId)) throw new ServiceError("invalid", "nodeId is invalid");
  const siteId = await siteIdFor(ctx);
  await requireEditor(ctx, siteId);
  await requirePaid(ctx, siteId);
  const existing = await getBinding(fileId, input.nodeId, ctx.source.provider);
  if (existing && existing.status !== "unlinked") throw new ServiceError("conflict", "This table is already linked to a Sheet.");

  const folder = await ensureSiteAssetFolder(ctx, siteId);
  if (!folder.ok || !folder.folderId) {
    throw new ServiceError(folder.ok ? "upstream_error" : folder.code === "forbidden" ? "forbidden" : "conflict", folder.ok ? "Could not prepare the asset folder." : folder.message);
  }

  const token = contentToken(ctx);
  const google = googleOf(ctx);
  const caption = (input.caption ?? "Data table").trim().slice(0, 80) || "Data table";
  const title = `${(input.pageTitle ?? "Page").trim() || "Page"} — ${caption}`.slice(0, 200);
  let sheetId: string | null = null;
  try {
    const created = await google.createSpreadsheet!(token, {
      name: title,
      parentId: folder.folderId,
      appProperties: {
        pagefirstManaged: "1",
        pagefirstSiteId: siteId,
        pagefirstFileId: fileId,
        pagefirstNodeId: input.nodeId,
      },
    });
    sheetId = created.id;
    await assertSheetAccess(ctx, sheetId, siteId);
    const grid = emptyGrid(true, DATA_TABLE_DEFAULT_ROWS, DATA_TABLE_DEFAULT_COLS);
    const range = a1Range(DATA_TABLE_TAB, grid.rows.length, grid.rows[0]!.length);
    await google.updateSheetValues!(token, sheetId, range, grid.rows);
    const hash = gridHash(grid);
    await putGrid(hash, grid);
    let modifiedTime: string | null = null;
    try {
      modifiedTime = (await providerFor(ctx).metadata?.(token, sheetId))?.modifiedTime ?? null;
    } catch {
      modifiedTime = null;
    }
    const binding: DataTableBinding = {
      siteId,
      provider: ctx.source.provider,
      fileId,
      nodeId: input.nodeId,
      sheetFileId: sheetId,
      actorSub: ctx.actor.sub!,
      tabName: DATA_TABLE_TAB,
      a1Range: range,
      headerRow: true,
      lastSyncedModifiedTime: modifiedTime,
      lastSyncedGridHash: hash,
      lastPublishedGridHash: null,
      lastPublishedModifiedTime: null,
      editorDirty: false,
      status: "ok",
      caption,
    };
    await putBinding(binding);
    return viewFrom(binding, grid, { editable: true });
  } catch (err) {
    if (sheetId && google.trashSpreadsheet) {
      await google.trashSpreadsheet(token, sheetId).catch(() => undefined);
    }
    if (err instanceof ServiceError || err instanceof PlanError) throw err;
    throw toServiceError(err, "Could not create the Sheet.", (text) => redact(text, token));
  }
}

export async function readDataTable(ctx: ServiceContext, fileId: string, nodeId: string): Promise<DataTableView> {
  requireScope(ctx, "pages:read");
  await assertPage(ctx, fileId);
  if (!isSafeId(nodeId)) throw new ServiceError("invalid", "nodeId is invalid");
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  if (!binding || binding.status === "unlinked") throw new ServiceError("not_found", "Data table not found");
  const allowed = await dataTablesAllowed(ctx);
  try {
    await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);
    const read = await readLiveGrid(ctx, binding);
    const hash = gridHash(read.grid);
    await putGrid(hash, read.grid);
    const next = { ...binding, tabName: read.tabName, a1Range: read.a1, lastSyncedGridHash: hash, lastSyncedModifiedTime: read.modifiedTime, status: "ok" as const };
    await putBinding(next);
    return viewFrom(next, read.grid, { editable: allowed });
  } catch (err) {
    const grid = await frozenOrEmpty(binding);
    await putBinding({ ...binding, status: "unavailable" });
    if (err instanceof ServiceError && err.code === "not_found") {
      return viewFrom({ ...binding, status: "unavailable" }, grid, { unavailable: true, editable: false });
    }
    return viewFrom({ ...binding, status: "unavailable" }, grid, { unavailable: true, editable: false });
  }
}

export async function writeDataTable(
  ctx: ServiceContext,
  fileId: string,
  nodeId: string,
  input: { headerRow?: boolean; rows: unknown; baseModifiedTime?: string | null; baseGridHash?: string | null; force?: boolean },
): Promise<DataTableView | DataTableConflict> {
  requireScope(ctx, "pages:commit");
  await assertPage(ctx, fileId);
  if (!isSafeId(nodeId)) throw new ServiceError("invalid", "nodeId is invalid");
  const siteId = await siteIdFor(ctx);
  await requireEditor(ctx, siteId);
  await requirePaid(ctx, siteId);
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  if (!binding || binding.status === "unlinked") throw new ServiceError("not_found", "Data table not found");
  await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);

  let grid: DataTableGrid;
  try {
    grid = normalizeGrid({ headerRow: input.headerRow ?? binding.headerRow, rows: input.rows });
  } catch (err) {
    throw new ServiceError("invalid", err instanceof Error ? err.message : "Invalid table");
  }
  if (grid.rows.length > DATA_TABLE_MAX_ROWS || (grid.rows[0]?.length ?? 0) > DATA_TABLE_MAX_COLS) {
    throw new ServiceError("invalid", `Data tables are limited to ${DATA_TABLE_MAX_ROWS} rows and ${DATA_TABLE_MAX_COLS} columns.`);
  }

  const live = await readLiveGrid(ctx, binding);
  const liveHash = gridHash(live.grid);
  const sheetChanged = (input.baseGridHash && liveHash !== input.baseGridHash)
    || (input.baseModifiedTime && live.modifiedTime && live.modifiedTime !== input.baseModifiedTime)
    || (binding.lastSyncedGridHash && liveHash !== binding.lastSyncedGridHash);
  if (sheetChanged && !input.force) {
    return {
      code: "conflict",
      message: "The Sheet changed since this table was last synced. Choose whether to keep your edits or load the Sheet.",
      editor: grid,
      sheet: live.grid,
      modifiedTime: live.modifiedTime,
    };
  }

  const modifiedTime = await writeLiveGrid(ctx, { ...binding, headerRow: grid.headerRow }, grid);
  const hash = gridHash(grid);
  await putGrid(hash, grid);
  const next: DataTableBinding = {
    ...binding,
    headerRow: grid.headerRow,
    a1Range: a1Range(binding.tabName, grid.rows.length, grid.rows[0]?.length ?? 1),
    lastSyncedGridHash: hash,
    lastSyncedModifiedTime: modifiedTime,
    editorDirty: false,
    status: "ok",
  };
  await putBinding(next);
  return viewFrom(next, grid, { editable: true });
}

export async function refreshDataTable(
  ctx: ServiceContext,
  fileId: string,
  nodeId: string,
  input: { editorDirty?: boolean; editorGridHash?: string | null } = {},
): Promise<DataTableView | DataTableConflict> {
  requireScope(ctx, "pages:read");
  await assertPage(ctx, fileId);
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  if (!binding || binding.status === "unlinked") throw new ServiceError("not_found", "Data table not found");
  await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);
  const live = await readLiveGrid(ctx, binding);
  const liveHash = gridHash(live.grid);
  if (input.editorDirty && input.editorGridHash && liveHash !== input.editorGridHash && liveHash !== binding.lastSyncedGridHash) {
    const editor = (await getGrid(input.editorGridHash)) ?? live.grid;
    return {
      code: "conflict",
      message: "The editor and the Sheet both changed. Choose whether to keep your edits or load the Sheet.",
      editor,
      sheet: live.grid,
      modifiedTime: live.modifiedTime,
    };
  }
  await putGrid(liveHash, live.grid);
  const next = { ...binding, lastSyncedGridHash: liveHash, lastSyncedModifiedTime: live.modifiedTime, editorDirty: false, status: "ok" as const, tabName: live.tabName, a1Range: live.a1 };
  await putBinding(next);
  return viewFrom(next, live.grid, { editable: await dataTablesAllowed(ctx) });
}

export async function unlinkDataTable(ctx: ServiceContext, fileId: string, nodeId: string, trashSheet: boolean): Promise<void> {
  requireScope(ctx, "pages:commit");
  await assertPage(ctx, fileId);
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  if (!binding) return;
  if (trashSheet) {
    const siteId = await siteIdFor(ctx);
    await requirePaid(ctx, siteId);
    await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);
    const google = googleOf(ctx);
    if (google.trashSpreadsheet) await google.trashSpreadsheet(contentToken(ctx), binding.sheetFileId);
  }
  await putBinding({ ...binding, status: "unlinked" });
}

export async function duplicateDataTable(ctx: ServiceContext, fileId: string, nodeId: string, newNodeId: string): Promise<DataTableView> {
  requireScope(ctx, "pages:commit");
  await assertPage(ctx, fileId);
  if (!isSafeId(newNodeId)) throw new ServiceError("invalid", "nodeId is invalid");
  const siteId = await siteIdFor(ctx);
  await requireEditor(ctx, siteId);
  await requirePaid(ctx, siteId);
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  if (!binding || binding.status === "unlinked") throw new ServiceError("not_found", "Data table not found");
  await assertSheetAccess(ctx, binding.sheetFileId, binding.siteId);
  const folder = await ensureSiteAssetFolder(ctx, siteId);
  if (!folder.ok || !folder.folderId) throw new ServiceError("conflict", folder.ok ? "Could not prepare the asset folder." : folder.message);
  const google = googleOf(ctx);
  if (!google.copySpreadsheet) throw new ServiceError("unsupported", "This content provider cannot copy Sheets.");
  const copied = await google.copySpreadsheet(contentToken(ctx), binding.sheetFileId, {
    name: `${binding.caption} copy`.slice(0, 200),
    parentId: folder.folderId,
    appProperties: {
      pagefirstManaged: "1",
      pagefirstSiteId: siteId,
      pagefirstFileId: fileId,
      pagefirstNodeId: newNodeId,
    },
  });
  await assertSheetAccess(ctx, copied.id, siteId);
  const grid = await frozenOrEmpty(binding);
  const hash = gridHash(grid);
  await putGrid(hash, grid);
  const next: DataTableBinding = {
    ...binding,
    nodeId: newNodeId,
    sheetFileId: copied.id,
    actorSub: ctx.actor.sub!,
    lastPublishedGridHash: null,
    lastPublishedModifiedTime: null,
    lastSyncedGridHash: hash,
    editorDirty: false,
    status: "ok",
  };
  await putBinding(next);
  return viewFrom(next, grid, { editable: true });
}

export async function recreateDataTable(ctx: ServiceContext, fileId: string, nodeId: string, pageTitleText?: string): Promise<DataTableView> {
  const binding = await getBinding(fileId, nodeId, ctx.source.provider);
  const grid = binding ? await frozenOrEmpty(binding) : emptyGrid();
  if (binding) await deleteBinding(fileId, nodeId, ctx.source.provider);
  const created = await createDataTable(ctx, fileId, { nodeId, caption: binding?.caption, pageTitle: pageTitleText });
  const written = await writeDataTable(ctx, fileId, nodeId, { headerRow: grid.headerRow, rows: grid.rows, force: true });
  if ("code" in written) return created;
  return written;
}

export async function relinkDataTable(ctx: ServiceContext, fileId: string, nodeId: string, sheetFileId: string): Promise<DataTableView> {
  requireScope(ctx, "pages:commit");
  await assertPage(ctx, fileId);
  if (!isSafeId(sheetFileId)) throw new ServiceError("invalid", "sheetFileId is invalid");
  const siteId = await siteIdFor(ctx);
  await requireEditor(ctx, siteId);
  await requirePaid(ctx, siteId);
  await assertSheetAccess(ctx, sheetFileId, siteId);
  const existing = await getBinding(fileId, nodeId, ctx.source.provider);
  const binding: DataTableBinding = {
    siteId,
    provider: ctx.source.provider,
    fileId,
    nodeId,
    sheetFileId,
    actorSub: ctx.actor.sub!,
    tabName: existing?.tabName ?? DATA_TABLE_TAB,
    a1Range: existing?.a1Range ?? a1Range(DATA_TABLE_TAB, DATA_TABLE_DEFAULT_ROWS, DATA_TABLE_DEFAULT_COLS),
    headerRow: existing?.headerRow ?? true,
    lastSyncedModifiedTime: null,
    lastSyncedGridHash: existing?.lastSyncedGridHash ?? null,
    lastPublishedGridHash: existing?.lastPublishedGridHash ?? null,
    lastPublishedModifiedTime: existing?.lastPublishedModifiedTime ?? null,
    editorDirty: false,
    status: "ok",
    caption: existing?.caption ?? "Data table",
  };
  await putBinding(binding);
  return readDataTable(ctx, fileId, nodeId);
}

export async function annotateSheetChanged<T extends { fileId: string; changed?: boolean }>(pages: T[], provider: ProviderId = GOOGLE_PROVIDER): Promise<T[]> {
  const bindings = await listBindingsForFiles(pages.map((page) => page.fileId), provider);
  const changedFiles = new Set(
    bindings
      .filter((binding) => binding.lastSyncedModifiedTime && binding.lastPublishedModifiedTime && binding.lastSyncedModifiedTime !== binding.lastPublishedModifiedTime)
      .map((binding) => binding.fileId),
  );
  return pages.map((page) => (changedFiles.has(page.fileId) ? { ...page, changed: true } : page));
}

export function pageHasDataTables(page: Page): boolean {
  return page.sections.some((section) => section.children.some((child) => child.kind === "block" && child.name === DATA_TABLE_BLOCK));
}

