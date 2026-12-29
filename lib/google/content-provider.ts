import type { AdoptResult, ContentProvider, MediaReader } from "@/lib/content/provider";
import { mediaOwnerKey } from "@/lib/media";
import { signMediaQuery } from "@/lib/media-token";
import { slugify } from "@/lib/content/slug";
import { mockMediaBase, withSimulatedTempShare } from "@/lib/dev/media";
import { databaseConfigured } from "@/lib/db/client";
import { devMockEnabled } from "@/lib/dev/mode";
import { planAdopt } from "@/lib/google/adopt";
import { batchUpdate, createDocument, createDriveFolder, driveMeta, fetchDocument, findDriveFoldersByAppProperties, getDriveFile, getDriveFolder, listChildFolders, listDocuments, listFolderTree, folderNames, moveFile, parentsOf, type DriveFileMeta, type DriveFolderMeta, type DriveMeta, type FolderInfo } from "@/lib/google/docs";
import {
  batchGetSheetValues,
  batchUpdateSpreadsheet,
  copySpreadsheet,
  createSpreadsheet,
  getSheetValues,
  getSpreadsheet,
  trashSpreadsheet,
  updateSheetValues,
  type SpreadsheetMeta,
} from "@/lib/google/sheets";
import { contentUriFor, fetchInlineImageBytes } from "@/lib/google/inline-images";
import { commitOpsLive } from "@/lib/google/live";
import { countSuggestions } from "@/lib/google/suggestions";
import { untrackedNodeIds } from "@/lib/page/diff";
import { parseDocument } from "@/lib/page/parse";
import type { DocsDocument } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";

/** Google's transport, independently replaceable by the development mock and unit tests. */
export type GoogleClient = {
  listDocuments(token: string, folderIds?: readonly string[]): Promise<{ id: string; name: string; modifiedTime?: string; parents?: string[] }[]>;
  moveFile?(token: string, fileId: string, toFolderId: string): Promise<void>;
  folderNames?(token: string, folderIds: readonly string[]): Promise<Record<string, FolderInfo>>;
  parentsOf?(token: string, fileId: string): Promise<string[]>;
  driveMeta?(token: string, fileId: string): Promise<DriveMeta>;
  getDriveFile?(token: string, fileId: string): Promise<DriveFileMeta>;
  getDriveFolder?(token: string, folderId: string): Promise<DriveFolderMeta>;
  findDriveFoldersByAppProperties?(token: string, props: Record<string, string>, parentId: string): Promise<DriveFolderMeta[]>;
  createDriveFolder?(token: string, input: { name: string; parentId: string; appProperties: Record<string, string> }): Promise<DriveFolderMeta>;
  listChildFolders?(token: string, parentId: string): Promise<{ id: string; name: string }[]>;
  listFolderTree?(token: string, rootId: string): Promise<{ folderIds: string[]; folders: Record<string, FolderInfo> }>;
  fetchDocument(token: string, fileId: string): Promise<DocsDocument>;
  createDocument(token: string, title: string, folderId?: string): Promise<DocsDocument>;
  batchUpdate(token: string, fileId: string, requests: object[]): Promise<unknown>;
  createSpreadsheet?(token: string, input: { name: string; parentId: string; appProperties: Record<string, string> }): Promise<{ id: string }>;
  copySpreadsheet?(token: string, fileId: string, input: { name: string; parentId: string; appProperties: Record<string, string> }): Promise<{ id: string }>;
  trashSpreadsheet?(token: string, fileId: string): Promise<void>;
  getSpreadsheet?(token: string, fileId: string): Promise<SpreadsheetMeta>;
  getSheetValues?(token: string, fileId: string, range: string): Promise<string[][]>;
  batchGetSheetValues?(token: string, requests: { fileId: string; range: string }[]): Promise<string[][][]>;
  updateSheetValues?(token: string, fileId: string, range: string, values: string[][]): Promise<void>;
  batchUpdateSpreadsheet?(token: string, fileId: string, requests: object[]): Promise<void>;
};

export const googleTransport: GoogleClient = {
  listDocuments, fetchDocument, createDocument, batchUpdate, parentsOf, driveMeta, folderNames, moveFile, getDriveFile, getDriveFolder, findDriveFoldersByAppProperties, createDriveFolder, listChildFolders, listFolderTree,
  createSpreadsheet, copySpreadsheet, trashSpreadsheet, getSpreadsheet, getSheetValues, batchGetSheetValues, updateSheetValues, batchUpdateSpreadsheet,
};

function parse(doc: DocsDocument) {
  return parseDocument(doc, slugify(doc.title ?? ""));
}

/** The content URI stays inside the Google adapter, including when the page is loaded lazily. */
export function googleMediaReader(token: string, loadDoc: () => Promise<DocsDocument>): MediaReader {
  let doc: Promise<DocsDocument> | undefined;
  return async (id) => {
    const uri = contentUriFor(await (doc ??= loadDoc()), id);
    return uri ? fetchInlineImageBytes(token, uri) : null;
  };
}

export function googleContentProvider(google: GoogleClient): ContentProvider {
  const adopt = async (token: string, fileId: string, doc: DocsDocument): Promise<AdoptResult> => {
    const plan = planAdopt(doc);
    if (plan.requests.length === 0) return { page: parse(doc), report: plan.report, wrote: false };
    await google.batchUpdate(token, fileId, plan.requests);
    return { page: parse(await google.fetchDocument(token, fileId)), report: plan.report, wrote: true };
  };

  return {
    async listPages(token, folderIds) {
      const files = await google.listDocuments(token, folderIds);
      return files.map((file) => ({
        fileId: file.id,
        title: file.name,
        path: slugify(file.name),
        revisionId: "",
        ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}),
        ...(file.parents?.[0] ? { folderId: file.parents[0] } : {}),
      }));
    },
    folderNames: google.folderNames && ((token, ids) => google.folderNames!(token, ids)),
    movePage: google.moveFile && ((token, fileId, folderId) => google.moveFile!(token, fileId, folderId)),
    parentsOf: google.parentsOf && ((token, fileId) => google.parentsOf!(token, fileId)),
    metadata: google.driveMeta && (async (token, fileId) => {
      const meta = await google.driveMeta!(token, fileId);
      return { modifiedTime: meta.modifiedTime, modifiedBy: meta.lastModifiedBy?.email ?? meta.lastModifiedBy?.name ?? null };
    }),
    async readPage(token, fileId) {
      const doc = await google.fetchDocument(token, fileId);
      return { page: parse(doc), pendingSuggestions: countSuggestions(doc), readMedia: googleMediaReader(token, async () => doc) };
    },
    readMedia: (token, fileId) => googleMediaReader(token, () => google.fetchDocument(token, fileId)),
    async createPage(token, title, folderId) {
      const doc = await google.createDocument(token, title, folderId);
      return parseDocument(doc, slugify(doc.title || title));
    },
    async commitOps(token, fileId, baseRevisionId, ops, request) {
      const doc = await google.fetchDocument(token, fileId);
      if (doc.revisionId && doc.revisionId !== baseRevisionId) {
        throw new ServiceError("conflict", "This doc changed. Reload to see it.", { page: parse(doc) });
      }
      const mock = devMockEnabled();
      await commitOpsLive(google, token, fileId, doc, ops, {
        mediaBase: process.env.APP_URL?.trim() || (mock ? mockMediaBase() : undefined),
        // Hosted media is owner-only; Google gets a one-minute signed URL (#353).
        mediaQuery: !mock && databaseConfigured() && request.sub ? (id) => signMediaQuery(id, mediaOwnerKey(request.sub!)) : undefined,
        withTempShare: mock
          ? (driveFileId, run) => withSimulatedTempShare(driveFileId, run, { actorSub: request.sub, requestId: request.requestId })
          : undefined,
      });
      // Track content added in Google Docs before the next import uses this as a baseline.
      return (await adopt(token, fileId, await google.fetchDocument(token, fileId))).page;
    },
    async adoptPage(token, fileId) {
      return adopt(token, fileId, await google.fetchDocument(token, fileId));
    },
    async readForImport(token, fileId, options) {
      let doc = await google.fetchDocument(token, fileId);
      const reviewedRevisionId = doc.revisionId ?? "";
      if (options.expectRevisionId && reviewedRevisionId !== options.expectRevisionId) {
        throw new ServiceError("conflict", "The Doc changed since it was reviewed. Run the import again.");
      }
      const plan = planAdopt(doc);
      const untracked = options.dryRun || plan.requests.length === 0
        ? untrackedNodeIds(doc, parseDocument(doc))
        : new Set<string>();
      if (!options.dryRun && plan.requests.length > 0) {
        await google.batchUpdate(token, fileId, plan.requests);
        doc = await google.fetchDocument(token, fileId);
      }
      return { page: parse(doc), reviewedRevisionId, report: plan.report, untracked, pendingSuggestions: countSuggestions(doc) };
    },
  };
}
