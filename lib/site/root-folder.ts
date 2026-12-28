import { databaseConfigured, query } from "@/lib/db/client";
import { isProviderFolderId } from "@/lib/content/ids";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { DEV_MOCK_MARKETING_FOLDER_ID, DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_SITE_ID } from "@/lib/dev/identity";
import { isDevMockSiteId } from "@/lib/dev/sites";
import { devMockMemory } from "@/lib/dev/memory";
import { FOLDER_ID, FOLDER_MIME, type DriveFileMeta } from "@/lib/google/docs";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { canAccessSite, type Role } from "@/lib/tenant/orgs";

/**
 * Per-site Google Drive root folder (#439). The user picks an existing folder
 * with the Google Picker; Pagefirst stores the id and a cached name.
 */

export type SiteRootFolder = {
  siteId: string;
  folderId: string | null;
  folderName: string | null;
};

type MemoryRoot = { folderId: string | null; folderName: string | null };

const memoryHolder = globalThis as typeof globalThis & { __pagefirstDevRootFolders?: Map<string, MemoryRoot> };

function memoryRoots(): Map<string, MemoryRoot> {
  return (memoryHolder.__pagefirstDevRootFolders ??= new Map());
}

/** Test and mock-reset hook: forget in-memory folder bindings. */
export function resetMemoryRootFolders(): void {
  memoryRoots().clear();
}

export function isFolderId(value: unknown): value is string {
  return typeof value === "string" && FOLDER_ID.test(value) && isProviderFolderId(GOOGLE_PROVIDER, value);
}

function memorySiteName(siteId: string): string {
  if (siteId === MARKETING_SITE_ID) return "pagefirst.io (marketing)";
  if (siteId === DEV_MOCK_SITE_ID) return "Personal site";
  if (siteId === DEV_MOCK_STUDIO_SITE_ID) return "Studio";
  return siteId;
}

/** Display name for a site the caller can already access. */
export async function siteDisplayName(siteId: string): Promise<string> {
  if (devMockMemory() || !databaseConfigured()) return memorySiteName(siteId);
  const rows = await query<{ id: string; org_name: string | null; owner_sub: string | null }>(
    `SELECT s.id, o.name AS org_name, s.owner_sub
       FROM sites s
       LEFT JOIN organizations o ON o.id = s.org_id
      WHERE s.id = $1`,
    [siteId],
  );
  const row = rows[0];
  if (!row) return siteId;
  if (row.id === MARKETING_SITE_ID) return "pagefirst.io (marketing)";
  if (row.org_name === "Personal") return "Personal site";
  return row.org_name || siteId;
}

export async function readRootFolder(siteId: string): Promise<SiteRootFolder> {
  if (devMockMemory() || !databaseConfigured()) {
    const row = memoryRoots().get(siteId);
    if (!row && siteId === MARKETING_SITE_ID) {
      return { siteId, folderId: DEV_MOCK_MARKETING_FOLDER_ID, folderName: "pagefirst.io" };
    }
    return { siteId, folderId: row?.folderId ?? null, folderName: row?.folderName ?? null };
  }
  const rows = await query<{ drive_root_folder_id: string | null; drive_root_folder_name: string | null }>(
    "SELECT drive_root_folder_id, drive_root_folder_name FROM sites WHERE id = $1",
    [siteId],
  );
  return {
    siteId,
    folderId: rows[0]?.drive_root_folder_id ?? null,
    folderName: rows[0]?.drive_root_folder_name ?? null,
  };
}

/** Bound folder id, or null when the site is unbound or unknown. */
export async function boundRootFolderId(siteId: string): Promise<string | null> {
  const row = await readRootFolder(siteId);
  return row.folderId && isFolderId(row.folderId) ? row.folderId : null;
}

export async function writeRootFolder(siteId: string, folderId: string, folderName: string): Promise<SiteRootFolder> {
  if (!isFolderId(folderId)) throw new Error("Invalid folder");
  const name = folderName.trim().slice(0, 200) || "Drive folder";
  if (devMockMemory() || !databaseConfigured()) {
    memoryRoots().set(siteId, { folderId, folderName: name });
    return { siteId, folderId, folderName: name };
  }
  await query("UPDATE sites SET drive_root_folder_id = $2, drive_root_folder_name = $3 WHERE id = $1", [siteId, folderId, name]);
  return { siteId, folderId, folderName: name };
}

export type FolderBindCheck =
  | { ok: true; meta: DriveFileMeta }
  | { ok: false; status: 400 | 403 | 404; error: string; needsPicker?: boolean };

/** Confirms a picked id is an accessible, non-trashed Drive folder. */
export function checkPickedFolder(meta: DriveFileMeta | null, status?: number): FolderBindCheck {
  if (status === 403 || status === 404 || !meta) {
    return { ok: false, status: status === 403 ? 403 : 404, error: "That Google Drive folder is not accessible.", needsPicker: true };
  }
  if (meta.trashed) return { ok: false, status: 400, error: "That Google Drive folder is in the trash." };
  if (meta.mimeType !== FOLDER_MIME) return { ok: false, status: 400, error: "Pick a Google Drive folder, not a file." };
  return { ok: true, meta };
}

export async function callerRoleAtLeast(sub: string, siteId: string, minimum: Role): Promise<boolean> {
  if (devMockMemory()) return isDevMockSiteId(siteId);
  if (!databaseConfigured()) return false;
  return canAccessSite(sub, siteId, minimum);
}
