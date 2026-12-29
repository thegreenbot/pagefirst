import { databaseConfigured, query } from "@/lib/db/client";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { devMockMemory } from "@/lib/dev/memory";
import {
  createInMemoryAssetFolderStore,
  isValidManagedFolderId,
  type AssetFolderRecord,
  type AssetFolderStore,
} from "@/lib/google/asset-folder";

/**
 * Server-side persistence for a site's managed Drive asset folder (#319).
 * Postgres when configured; otherwise an in-memory map for `PAGEFIRST_DEV_MOCK`.
 */

const memoryHolder = globalThis as typeof globalThis & { __pagefirstDevAssetFolders?: AssetFolderStore };

function memoryStore(): AssetFolderStore {
  return (memoryHolder.__pagefirstDevAssetFolders ??= createInMemoryAssetFolderStore());
}

/** Test and mock-reset hook: forget in-memory asset-folder records. */
export function resetMemoryAssetFolders(): void {
  memoryHolder.__pagefirstDevAssetFolders = createInMemoryAssetFolderStore();
}

type Row = {
  site_id: string;
  provider: string;
  folder_id: string;
  folder_name: string;
  owner_sub: string;
  app_properties: Record<string, string> | string;
  created_at: Date | string;
};

function parseProps(value: Row["app_properties"]): Record<string, string> {
  if (typeof value === "string") {
    try {
      return parseProps(JSON.parse(value) as Record<string, string>);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

function fromRow(row: Row): AssetFolderRecord | null {
  if (!isValidManagedFolderId(row.folder_id)) return null;
  return {
    siteId: row.site_id,
    provider: row.provider === GOOGLE_PROVIDER ? GOOGLE_PROVIDER : GOOGLE_PROVIDER,
    folderId: row.folder_id,
    name: row.folder_name,
    ownerSub: row.owner_sub,
    appProperties: parseProps(row.app_properties),
    createdAt: typeof row.created_at === "string" ? row.created_at : row.created_at.toISOString(),
  };
}

function memoryEnabled(): boolean {
  return devMockMemory() || !databaseConfigured();
}

export function assetFolderStore(): AssetFolderStore {
  if (memoryEnabled()) return memoryStore();
  return postgresStore;
}

const postgresStore: AssetFolderStore = {
  async get(siteId: string): Promise<AssetFolderRecord | null> {
    const rows = await query<Row>(
      "SELECT site_id, provider, folder_id, folder_name, owner_sub, app_properties, created_at FROM site_asset_folders WHERE site_id = $1",
      [siteId],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  },

  async putIfAbsent(record: AssetFolderRecord): Promise<AssetFolderRecord> {
    if (!isValidManagedFolderId(record.folderId)) throw new Error("Invalid folder");
    await query(
      `INSERT INTO site_asset_folders (site_id, provider, folder_id, folder_name, owner_sub, app_properties, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (site_id) DO NOTHING`,
      [
        record.siteId,
        record.provider,
        record.folderId,
        record.name,
        record.ownerSub,
        JSON.stringify(record.appProperties),
        record.createdAt,
      ],
    );
    const stored = await postgresStore.get(record.siteId);
    if (!stored) throw new Error("Managed asset folder was not stored.");
    return stored;
  },

  async delete(siteId: string): Promise<void> {
    await query("DELETE FROM site_asset_folders WHERE site_id = $1", [siteId]);
  },
};
