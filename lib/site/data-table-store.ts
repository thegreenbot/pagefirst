import { databaseConfigured, query } from "@/lib/db/client";
import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { isSafeId } from "@/lib/page/types";
import type { DataTableGrid } from "@/lib/data-tables/grid";

export type DataTableStatus = "ok" | "unavailable" | "unlinked";

export type DataTableBinding = {
  siteId: string;
  provider: ProviderId;
  fileId: string;
  nodeId: string;
  sheetFileId: string;
  actorSub: string;
  tabName: string;
  a1Range: string;
  headerRow: boolean;
  lastSyncedModifiedTime: string | null;
  lastSyncedGridHash: string | null;
  lastPublishedGridHash: string | null;
  lastPublishedModifiedTime: string | null;
  editorDirty: boolean;
  status: DataTableStatus;
  caption: string;
};

export type FrozenGrid = DataTableGrid & { gridHash: string };

type BindingRow = {
  site_id: string;
  provider: string;
  file_id: string;
  node_id: string;
  sheet_file_id: string;
  actor_sub: string;
  tab_name: string;
  a1_range: string;
  header_row: boolean;
  last_synced_modified_time: Date | string | null;
  last_synced_grid_hash: string | null;
  last_published_grid_hash: string | null;
  last_published_modified_time: Date | string | null;
  editor_dirty: boolean;
  status: DataTableStatus;
  caption: string;
};

const memoryHolder = globalThis as typeof globalThis & {
  __pagefirstDataTables?: Map<string, DataTableBinding>;
  __pagefirstDataTableGrids?: Map<string, FrozenGrid>;
};

function memoryBindings(): Map<string, DataTableBinding> {
  return (memoryHolder.__pagefirstDataTables ??= new Map());
}

function memoryGrids(): Map<string, FrozenGrid> {
  return (memoryHolder.__pagefirstDataTableGrids ??= new Map());
}

export function resetMemoryDataTables(): void {
  memoryHolder.__pagefirstDataTables = new Map();
  memoryHolder.__pagefirstDataTableGrids = new Map();
}

function keyOf(provider: string, fileId: string, nodeId: string): string {
  return `${provider}\0${fileId}\0${nodeId}`;
}

function iso(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function fromRow(row: BindingRow): DataTableBinding {
  return {
    siteId: row.site_id,
    provider: row.provider as ProviderId,
    fileId: row.file_id,
    nodeId: row.node_id,
    sheetFileId: row.sheet_file_id,
    actorSub: row.actor_sub,
    tabName: row.tab_name,
    a1Range: row.a1_range,
    headerRow: row.header_row,
    lastSyncedModifiedTime: iso(row.last_synced_modified_time),
    lastSyncedGridHash: row.last_synced_grid_hash,
    lastPublishedGridHash: row.last_published_grid_hash,
    lastPublishedModifiedTime: iso(row.last_published_modified_time),
    editorDirty: row.editor_dirty,
    status: row.status,
    caption: row.caption,
  };
}

function memoryStoreEnabled(): boolean {
  return !databaseConfigured();
}

export async function getBinding(fileId: string, nodeId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<DataTableBinding | null> {
  if (!isSafeId(fileId) || !isSafeId(nodeId)) return null;
  if (memoryStoreEnabled()) return memoryBindings().get(keyOf(provider, fileId, nodeId)) ?? null;
  const rows = await query<BindingRow>(
    "SELECT * FROM data_table_bindings WHERE provider = $1 AND file_id = $2 AND node_id = $3",
    [provider, fileId, nodeId],
  );
  return rows[0] ? fromRow(rows[0]) : null;
}

export async function listBindings(fileId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<DataTableBinding[]> {
  if (!isSafeId(fileId)) return [];
  if (memoryStoreEnabled()) return [...memoryBindings().values()].filter((row) => row.provider === provider && row.fileId === fileId && row.status !== "unlinked");
  const rows = await query<BindingRow>(
    "SELECT * FROM data_table_bindings WHERE provider = $1 AND file_id = $2 AND status <> 'unlinked'",
    [provider, fileId],
  );
  return rows.map(fromRow);
}

export async function listBindingsForFiles(fileIds: string[], provider: ProviderId = GOOGLE_PROVIDER): Promise<DataTableBinding[]> {
  const safe = fileIds.filter(isSafeId);
  if (safe.length === 0) return [];
  if (memoryStoreEnabled()) return [...memoryBindings().values()].filter((row) => row.provider === provider && safe.includes(row.fileId) && row.status !== "unlinked");
  const rows = await query<BindingRow>(
    "SELECT * FROM data_table_bindings WHERE provider = $1 AND file_id = ANY($2::text[]) AND status <> 'unlinked'",
    [provider, safe],
  );
  return rows.map(fromRow);
}

export async function putBinding(binding: DataTableBinding): Promise<void> {
  if (!isSafeId(binding.fileId) || !isSafeId(binding.nodeId) || !isSafeId(binding.sheetFileId)) {
    throw new Error("Invalid data table id");
  }
  if (memoryStoreEnabled()) {
    memoryBindings().set(keyOf(binding.provider, binding.fileId, binding.nodeId), { ...binding });
    return;
  }
  await query(
    `INSERT INTO data_table_bindings (
        site_id, provider, file_id, node_id, sheet_file_id, actor_sub, tab_name, a1_range, header_row,
        last_synced_modified_time, last_synced_grid_hash, last_published_grid_hash, last_published_modified_time,
        editor_dirty, status, caption, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
      ON CONFLICT (provider, file_id, node_id) DO UPDATE SET
        site_id = EXCLUDED.site_id,
        sheet_file_id = EXCLUDED.sheet_file_id,
        actor_sub = EXCLUDED.actor_sub,
        tab_name = EXCLUDED.tab_name,
        a1_range = EXCLUDED.a1_range,
        header_row = EXCLUDED.header_row,
        last_synced_modified_time = EXCLUDED.last_synced_modified_time,
        last_synced_grid_hash = EXCLUDED.last_synced_grid_hash,
        last_published_grid_hash = EXCLUDED.last_published_grid_hash,
        last_published_modified_time = EXCLUDED.last_published_modified_time,
        editor_dirty = EXCLUDED.editor_dirty,
        status = EXCLUDED.status,
        caption = EXCLUDED.caption,
        updated_at = now()`,
    [
      binding.siteId,
      binding.provider,
      binding.fileId,
      binding.nodeId,
      binding.sheetFileId,
      binding.actorSub,
      binding.tabName,
      binding.a1Range,
      binding.headerRow,
      binding.lastSyncedModifiedTime,
      binding.lastSyncedGridHash,
      binding.lastPublishedGridHash,
      binding.lastPublishedModifiedTime,
      binding.editorDirty,
      binding.status,
      binding.caption,
    ],
  );
}

export async function deleteBinding(fileId: string, nodeId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<void> {
  if (memoryStoreEnabled()) {
    memoryBindings().delete(keyOf(provider, fileId, nodeId));
    return;
  }
  await query("DELETE FROM data_table_bindings WHERE provider = $1 AND file_id = $2 AND node_id = $3", [provider, fileId, nodeId]);
}

export async function putGrid(gridHash: string, grid: DataTableGrid): Promise<void> {
  const frozen: FrozenGrid = { ...grid, gridHash };
  if (memoryStoreEnabled()) {
    memoryGrids().set(gridHash, frozen);
    return;
  }
  await query(
    `INSERT INTO data_table_grids (grid_hash, grid) VALUES ($1, $2::jsonb)
     ON CONFLICT (grid_hash) DO NOTHING`,
    [gridHash, JSON.stringify(grid)],
  );
}

export async function getGrid(gridHash: string | null): Promise<FrozenGrid | null> {
  if (!gridHash) return null;
  if (memoryStoreEnabled()) return memoryGrids().get(gridHash) ?? null;
  const rows = await query<{ grid_hash: string; grid: DataTableGrid | string }>("SELECT grid_hash, grid FROM data_table_grids WHERE grid_hash = $1", [gridHash]);
  if (!rows[0]) return null;
  const grid = typeof rows[0].grid === "string" ? (JSON.parse(rows[0].grid) as DataTableGrid) : rows[0].grid;
  return { ...grid, gridHash: rows[0].grid_hash };
}
