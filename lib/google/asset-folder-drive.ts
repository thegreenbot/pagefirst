import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { googleTransport, type GoogleClient } from "@/lib/google/content-provider";
import {
  createDriveFolder,
  findDriveFoldersByAppProperties,
  getDriveFolder,
  FOLDER_MIME,
} from "@/lib/google/docs";
import { quotaSubject, withGoogleQuota } from "@/lib/service/quota";
import type { ServiceContext } from "@/lib/service/context";
import type { DriveFolderClient, DriveFolderMeta } from "./asset-folder";

function asMeta(folder: {
  id: string;
  name: string;
  appProperties?: Record<string, string>;
  trashed?: boolean;
  parents?: string[];
}): DriveFolderMeta {
  return {
    id: folder.id,
    name: folder.name,
    appProperties: { ...(folder.appProperties ?? {}) },
    trashed: folder.trashed === true,
    ...(folder.parents ? { parents: [...folder.parents] } : {}),
  };
}

function clientFromGoogle(google: GoogleClient): DriveFolderClient {
  return {
    async findByAppProperty(token, props, parentId) {
      const found = google.findDriveFoldersByAppProperties
        ? await google.findDriveFoldersByAppProperties(token, props, parentId)
        : await findDriveFoldersByAppProperties(token, props, parentId);
      return found.map(asMeta);
    },
    async createFolder(token, input) {
      const created = google.createDriveFolder
        ? await google.createDriveFolder(token, input)
        : await createDriveFolder(token, input);
      return asMeta(created);
    },
    async getFolder(token, folderId) {
      try {
        const meta = google.getDriveFolder ? await google.getDriveFolder(token, folderId) : await getDriveFolder(token, folderId);
        if (meta.mimeType && meta.mimeType !== FOLDER_MIME) return null;
        return asMeta(meta);
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (/\(404\)/.test(message)) return null;
        throw err;
      }
    },
  };
}

/** Drive folder client for the current request: mock Docs in dev-mock, otherwise live Google with quota. */
export function driveFolderClientFor(ctx: ServiceContext): DriveFolderClient {
  if (ctx.source.adapter && devMockEnabled()) {
    return clientFromGoogle(devMockDocs().client());
  }
  if (devMockEnabled() && !ctx.source.adapter) {
    return clientFromGoogle(devMockDocs().client());
  }
  return clientFromGoogle(withGoogleQuota(googleTransport, quotaSubject(ctx)));
}
