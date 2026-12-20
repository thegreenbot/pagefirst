import { isProviderFolderId } from "@/lib/content/ids";
import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { ServiceError } from "@/lib/service/context";

/**
 * Prototype seam for per-site managed Google Drive asset folders under `drive.file` (#319).
 *
 * Production wiring (schema migration, route integration, and Picker handoff UI)
 * remains gated on the staging spike (#318). Nothing in this module reads cookies,
 * calls live Google APIs, or widens a credential's `folderIds` allow-list.
 */

export const MANAGED_FOLDER_APP_PROPERTY = "pagefirstManaged";
export const MANAGED_FOLDER_APP_PROPERTY_VALUE = "1";
export const SITE_ID_APP_PROPERTY = "pagefirstSiteId";

/** Stable Drive `appProperties` identifying a Pagefirst-managed asset folder. */
export function managedFolderAppProperties(siteId: string): Record<string, string> {
  return {
    [MANAGED_FOLDER_APP_PROPERTY]: MANAGED_FOLDER_APP_PROPERTY_VALUE,
    [SITE_ID_APP_PROPERTY]: siteId,
  };
}

/** Human-readable Drive folder name for a site's managed assets. */
export function managedFolderName(siteId: string): string {
  return `Pagefirst Assets (${siteId})`;
}

/** Validates a managed folder id against the Google provider folder id rule. */
export function isValidManagedFolderId(id: unknown): id is string {
  return typeof id === "string" && isProviderFolderId(GOOGLE_PROVIDER, id);
}

export type AssetFolderRecord = {
  siteId: string;
  provider: ProviderId;
  folderId: string;
  name: string;
  ownerSub: string;
  appProperties: Record<string, string>;
  createdAt: string;
};

export type DriveFolderMeta = {
  id: string;
  name: string;
  appProperties: Record<string, string>;
  trashed?: boolean;
};

export type DriveFolderClient = {
  findByAppProperty(token: string, props: Record<string, string>): Promise<DriveFolderMeta[]>;
  createFolder(
    token: string,
    input: { name: string; appProperties: Record<string, string> },
  ): Promise<DriveFolderMeta>;
  getFolder(token: string, folderId: string): Promise<DriveFolderMeta | null>;
};

export type AssetFolderStore = {
  get(siteId: string): Promise<AssetFolderRecord | null>;
  putIfAbsent(record: AssetFolderRecord): Promise<AssetFolderRecord>;
  delete(siteId: string): Promise<void>;
};

export type EnsureAssetFolderResult =
  | { ok: true; record: AssetFolderRecord; created: boolean; reusedFromDrive: boolean }
  | {
      ok: false;
      code: "picker_handoff_required";
      folderId: string;
      ownerSub: string;
      message: string;
    }
  | {
      ok: false;
      code: "invalid_folder_id" | "folder_trashed" | "forbidden" | "not_found" | "upstream_error";
      message: string;
    };

function statusFromError(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const raw =
      (err as { status?: unknown }).status ?? (err as { statusCode?: unknown }).statusCode;
    if (typeof raw === "number") return raw;
  }
  if (err instanceof Error) {
    const match = /\((\d{3})\)/.exec(err.message);
    if (match) return Number(match[1]);
  }
  return null;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function cloneRecord(record: AssetFolderRecord): AssetFolderRecord {
  return { ...record, appProperties: { ...record.appProperties } };
}

function cloneFolderMeta(meta: DriveFolderMeta): DriveFolderMeta {
  return { ...meta, appProperties: { ...meta.appProperties } };
}

/**
 * Ensures a site has an accessible managed Google Drive asset folder under `drive.file`.
 *
 * - Reuses an existing store record after verifying it is valid, accessible, and not trashed.
 * - Under `drive.file`, if a non-owner receives 403/404 for the stored folder, returns
 *   `picker_handoff_required` (Option A multi-member access) instead of creating a duplicate.
 * - When absent from the store, checks Drive via `appProperties` before creating so retries
 *   and races remain idempotent.
 * - Never persists partial state in `store` when Drive lookup or creation fails.
 */
export async function ensureManagedAssetFolder(
  deps: { drive: DriveFolderClient; store: AssetFolderStore },
  input: { siteId: string; actorSub: string; accessToken: string },
): Promise<EnsureAssetFolderResult> {
  const siteId = input.siteId.trim();
  const actorSub = input.actorSub.trim();
  if (!siteId) throw new ServiceError("invalid", "siteId is required");
  if (!actorSub) throw new ServiceError("invalid", "actorSub is required");

  const { drive, store } = deps;
  const { accessToken } = input;

  const existing = await store.get(siteId);
  if (existing) {
    if (!isValidManagedFolderId(existing.folderId)) {
      return {
        ok: false,
        code: "invalid_folder_id",
        message: "Stored managed asset folder id is invalid.",
      };
    }

    let meta: DriveFolderMeta | null;
    try {
      meta = await drive.getFolder(accessToken, existing.folderId);
    } catch (err) {
      const status = statusFromError(err);
      if (status === 403 || status === 404) {
        if (actorSub !== existing.ownerSub) {
          return {
            ok: false,
            code: "picker_handoff_required",
            folderId: existing.folderId,
            ownerSub: existing.ownerSub,
            message:
              "This Google account does not yet have drive.file access to the site asset folder; open Google Picker to grant access.",
          };
        }
        return {
          ok: false,
          code: status === 403 ? "forbidden" : "not_found",
          message: errorMessage(err, "Managed asset folder is not accessible."),
        };
      }
      return {
        ok: false,
        code: "upstream_error",
        message: errorMessage(err, "Failed to verify managed asset folder."),
      };
    }

    if (!meta) {
      if (actorSub !== existing.ownerSub) {
        return {
          ok: false,
          code: "picker_handoff_required",
          folderId: existing.folderId,
          ownerSub: existing.ownerSub,
          message:
            "This Google account does not yet have drive.file access to the site asset folder; open Google Picker to grant access.",
        };
      }
      return {
        ok: false,
        code: "not_found",
        message: "Managed asset folder was not found in Drive.",
      };
    }

    if (meta.trashed) {
      return {
        ok: false,
        code: "folder_trashed",
        message: "Managed asset folder is in the trash.",
      };
    }

    return { ok: true, record: existing, created: false, reusedFromDrive: false };
  }

  const props = managedFolderAppProperties(siteId);
  const name = managedFolderName(siteId);

  let found: DriveFolderMeta[];
  try {
    found = await drive.findByAppProperty(accessToken, props);
  } catch (err) {
    const status = statusFromError(err);
    return {
      ok: false,
      code: status === 403 ? "forbidden" : "upstream_error",
      message: errorMessage(err, "Failed to search Drive for managed asset folder."),
    };
  }

  const liveMatch = found.find((folder) => !folder.trashed);
  if (liveMatch) {
    if (!isValidManagedFolderId(liveMatch.id)) {
      return {
        ok: false,
        code: "invalid_folder_id",
        message: "Drive returned an invalid managed asset folder id.",
      };
    }
    const candidate: AssetFolderRecord = {
      siteId,
      provider: GOOGLE_PROVIDER,
      folderId: liveMatch.id,
      name: liveMatch.name || name,
      ownerSub: actorSub,
      appProperties: { ...liveMatch.appProperties, ...props },
      createdAt: new Date().toISOString(),
    };
    const record = await store.putIfAbsent(candidate);
    return { ok: true, record, created: false, reusedFromDrive: true };
  }

  let createdMeta: DriveFolderMeta;
  try {
    createdMeta = await drive.createFolder(accessToken, { name, appProperties: props });
  } catch (err) {
    const status = statusFromError(err);
    return {
      ok: false,
      code: status === 403 ? "forbidden" : "upstream_error",
      message: errorMessage(err, "Failed to create managed asset folder in Drive."),
    };
  }

  if (!isValidManagedFolderId(createdMeta.id)) {
    return {
      ok: false,
      code: "invalid_folder_id",
      message: "Drive returned an invalid folder id after creation.",
    };
  }

  const candidate: AssetFolderRecord = {
    siteId,
    provider: GOOGLE_PROVIDER,
    folderId: createdMeta.id,
    name: createdMeta.name || name,
    ownerSub: actorSub,
    appProperties: { ...createdMeta.appProperties, ...props },
    createdAt: new Date().toISOString(),
  };
  const record = await store.putIfAbsent(candidate);
  return { ok: true, record, created: record.folderId === createdMeta.id, reusedFromDrive: false };
}

/**
 * Enforces that a credential's `folderIds` allow-list explicitly includes the managed folder.
 *
 * Full browser sessions omit `folderIds` (`undefined`) and are allowed through.
 * Scoped credentials must carry an explicit match; this helper fails closed and never widens
 * `folderIds`.
 */
export function assertManagedFolderAllowed(
  folderIds: readonly string[] | undefined,
  managedFolderId: string,
): void {
  if (folderIds === undefined) return;
  if (!isValidManagedFolderId(managedFolderId) || !folderIds.includes(managedFolderId)) {
    throw new ServiceError("forbidden", "Managed asset folder is not allowed for this credential.");
  }
}

/** In-memory `AssetFolderStore` for unit tests and future `PAGEFIRST_DEV_MOCK` wiring. */
export function createInMemoryAssetFolderStore(): AssetFolderStore {
  const rows = new Map<string, AssetFolderRecord>();
  return {
    async get(siteId: string): Promise<AssetFolderRecord | null> {
      const row = rows.get(siteId);
      return row ? cloneRecord(row) : null;
    },
    async putIfAbsent(record: AssetFolderRecord): Promise<AssetFolderRecord> {
      const existing = rows.get(record.siteId);
      if (existing) return cloneRecord(existing);
      const stored = cloneRecord(record);
      rows.set(record.siteId, stored);
      return cloneRecord(stored);
    },
    async delete(siteId: string): Promise<void> {
      rows.delete(siteId);
    },
  };
}

/** In-memory `DriveFolderClient` for unit tests and future `PAGEFIRST_DEV_MOCK` wiring. */
export function createMockDriveFolderClient(
  initialFolders: readonly DriveFolderMeta[] = [],
): DriveFolderClient {
  const folders = new Map<string, DriveFolderMeta>();
  for (const folder of initialFolders) {
    folders.set(folder.id, cloneFolderMeta(folder));
  }
  let seq = 1;
  return {
    async findByAppProperty(
      _token: string,
      props: Record<string, string>,
    ): Promise<DriveFolderMeta[]> {
      const entries = Object.entries(props);
      const matches: DriveFolderMeta[] = [];
      for (const folder of folders.values()) {
        if (entries.every(([key, value]) => folder.appProperties[key] === value)) {
          matches.push(cloneFolderMeta(folder));
        }
      }
      return matches;
    },
    async createFolder(
      _token: string,
      input: { name: string; appProperties: Record<string, string> },
    ): Promise<DriveFolderMeta> {
      const id = `mock_asset_folder_${String(seq++).padStart(4, "0")}`;
      const meta: DriveFolderMeta = {
        id,
        name: input.name,
        appProperties: { ...input.appProperties },
        trashed: false,
      };
      folders.set(id, meta);
      return cloneFolderMeta(meta);
    },
    async getFolder(_token: string, folderId: string): Promise<DriveFolderMeta | null> {
      const folder = folders.get(folderId);
      return folder ? cloneFolderMeta(folder) : null;
    },
  };
}
