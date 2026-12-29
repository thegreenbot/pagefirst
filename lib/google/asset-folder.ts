import { isProviderFolderId } from "@/lib/content/ids";
import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { isSafeId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { isSiteId } from "@/lib/site/ids";

/**
 * Per-site managed Google Drive asset folders under `drive.file` (#319).
 *
 * Each folder is created as a subfolder of the site's bound Drive root (#439).
 * Nothing in this module reads cookies or widens a credential's `folderIds`
 * allow-list.
 */

export const MANAGED_FOLDER_APP_PROPERTY = "pagefirstManaged";
export const MANAGED_FOLDER_APP_PROPERTY_VALUE = "1";
export const SITE_ID_APP_PROPERTY = "pagefirstSiteId";

export const ROOT_FOLDER_UNBOUND_MESSAGE =
  "Bind this site's Google Drive root folder before creating the managed asset folder.";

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
  return typeof id === "string" && isSafeId(id) && isProviderFolderId(GOOGLE_PROVIDER, id);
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
  parents?: string[];
};

export type DriveFolderClient = {
  findByAppProperty(token: string, props: Record<string, string>, parentId: string): Promise<DriveFolderMeta[]>;
  createFolder(
    token: string,
    input: { name: string; parentId: string; appProperties: Record<string, string> },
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
      code:
        | "invalid_folder_id"
        | "folder_trashed"
        | "folder_moved"
        | "forbidden"
        | "not_found"
        | "upstream_error"
        | "root_folder_unbound";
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
  return { ...meta, appProperties: { ...meta.appProperties }, ...(meta.parents ? { parents: [...meta.parents] } : {}) };
}

function pickerHandoff(folderId: string, ownerSub: string): EnsureAssetFolderResult {
  return {
    ok: false,
    code: "picker_handoff_required",
    folderId,
    ownerSub,
    message:
      "This Google account does not yet have drive.file access to the site asset folder; open Google Picker to grant access.",
  };
}

function outsideRoot(meta: DriveFolderMeta, driveRootFolderId: string): boolean {
  return Array.isArray(meta.parents) && meta.parents.length > 0 && !meta.parents.includes(driveRootFolderId);
}

/**
 * Ensures a site has an accessible managed Google Drive asset folder under `drive.file`.
 *
 * - Requires a bound site Drive root; otherwise fails with `root_folder_unbound` and writes nothing.
 * - Reuses an existing store record after verifying it is valid, accessible, not trashed, and still
 *   inside the site root.
 * - Under `drive.file`, if a non-owner receives 403/404 for the stored folder, returns
 *   `picker_handoff_required` (Option A multi-member access) instead of creating a duplicate.
 * - When absent from the store, checks Drive via `appProperties` inside the site root before
 *   creating so retries and races remain idempotent.
 * - Never persists partial state in `store` when Drive lookup or creation fails.
 */
export async function ensureManagedAssetFolder(
  deps: { drive: DriveFolderClient; store: AssetFolderStore },
  input: { siteId: string; actorSub: string; accessToken: string; driveRootFolderId: string | null | undefined },
): Promise<EnsureAssetFolderResult> {
  const siteId = input.siteId.trim();
  const actorSub = input.actorSub.trim();
  if (!siteId) throw new ServiceError("invalid", "siteId is required");
  if (!actorSub) throw new ServiceError("invalid", "actorSub is required");
  if (!isSiteId(siteId)) throw new ServiceError("invalid", "siteId is invalid");

  const driveRootFolderId = typeof input.driveRootFolderId === "string" ? input.driveRootFolderId.trim() : "";
  if (!driveRootFolderId || !isValidManagedFolderId(driveRootFolderId)) {
    return { ok: false, code: "root_folder_unbound", message: ROOT_FOLDER_UNBOUND_MESSAGE };
  }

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
        if (actorSub !== existing.ownerSub) return pickerHandoff(existing.folderId, existing.ownerSub);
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
      if (actorSub !== existing.ownerSub) return pickerHandoff(existing.folderId, existing.ownerSub);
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

    if (outsideRoot(meta, driveRootFolderId)) {
      return {
        ok: false,
        code: "folder_moved",
        message: "Managed asset folder is no longer inside this site's Drive root folder.",
      };
    }

    return { ok: true, record: existing, created: false, reusedFromDrive: false };
  }

  const props = managedFolderAppProperties(siteId);
  const name = managedFolderName(siteId);

  let found: DriveFolderMeta[];
  try {
    found = await drive.findByAppProperty(accessToken, props, driveRootFolderId);
  } catch (err) {
    const status = statusFromError(err);
    return {
      ok: false,
      code: status === 403 ? "forbidden" : "upstream_error",
      message: errorMessage(err, "Failed to search Drive for managed asset folder."),
    };
  }

  const liveMatch = found.find((folder) => !folder.trashed && !outsideRoot(folder, driveRootFolderId));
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
    createdMeta = await drive.createFolder(accessToken, { name, parentId: driveRootFolderId, appProperties: props });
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

/** In-memory `AssetFolderStore` for unit tests and `PAGEFIRST_DEV_MOCK` wiring. */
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

type MockFolderRow = DriveFolderMeta & { parentId: string };

/** In-memory `DriveFolderClient` for unit tests. Folders are created under `parentId`. */
export function createMockDriveFolderClient(
  initialFolders: readonly (DriveFolderMeta & { parentId?: string })[] = [],
): DriveFolderClient {
  const folders = new Map<string, MockFolderRow>();
  for (const folder of initialFolders) {
    folders.set(folder.id, { ...cloneFolderMeta(folder), parentId: folder.parentId ?? folder.parents?.[0] ?? "" });
  }
  let seq = 1;
  return {
    async findByAppProperty(
      _token: string,
      props: Record<string, string>,
      parentId: string,
    ): Promise<DriveFolderMeta[]> {
      const entries = Object.entries(props);
      const matches: DriveFolderMeta[] = [];
      for (const folder of folders.values()) {
        if (folder.parentId !== parentId) continue;
        if (entries.every(([key, value]) => folder.appProperties[key] === value)) {
          matches.push(cloneFolderMeta({ ...folder, parents: folder.parentId ? [folder.parentId] : [] }));
        }
      }
      return matches;
    },
    async createFolder(
      _token: string,
      input: { name: string; parentId: string; appProperties: Record<string, string> },
    ): Promise<DriveFolderMeta> {
      const id = `mock_asset_folder_${String(seq++).padStart(4, "0")}`;
      const meta: MockFolderRow = {
        id,
        name: input.name,
        appProperties: { ...input.appProperties },
        trashed: false,
        parentId: input.parentId,
        parents: [input.parentId],
      };
      folders.set(id, meta);
      return cloneFolderMeta(meta);
    },
    async getFolder(_token: string, folderId: string): Promise<DriveFolderMeta | null> {
      const folder = folders.get(folderId);
      return folder ? cloneFolderMeta({ ...folder, parents: folder.parentId ? [folder.parentId] : folder.parents }) : null;
    },
  };
}
