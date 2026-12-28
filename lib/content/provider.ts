import type { Op, Page, PageSummary } from "@/lib/page/types";

/** A folder's display name and its parent folder, for the page tree (#410). */
export type FolderInfo = { name: string; parent?: string };

export const GOOGLE_PROVIDER = "google";
export type ProviderId = typeof GOOGLE_PROVIDER;

export type MediaBytes = { mime: string; bytes: Uint8Array };
export type MediaReader = (id: string) => Promise<MediaBytes | null>;
export type ContentMetadata = { modifiedTime: string | null; modifiedBy: string | null };

export type AdoptReport = {
  adopted: number;
  duplicated: { id: string; copies: number }[];
  orphans: string[];
  reanchored: string[];
};

export type AdoptResult = { page: Page; report: AdoptReport; wrote: boolean };

export type ContentProvider = {
  listPages(token: string, folderIds?: readonly string[]): Promise<PageSummary[]>;
  /** Moves a page into another folder (#410). Optional: a provider without it cannot move pages. */
  movePage?(token: string, fileId: string, folderId: string): Promise<void>;
  /** Folder display names for the page tree (#410). Optional: a provider without it shows pages unsectioned. */
  folderNames?(token: string, folderIds: readonly string[]): Promise<Record<string, FolderInfo>>;
  parentsOf?(token: string, fileId: string): Promise<string[]>;
  metadata?(token: string, fileId: string): Promise<ContentMetadata>;
  readPage(token: string, fileId: string): Promise<{ page: Page; pendingSuggestions: number; readMedia?: MediaReader }>;
  /** One reader for the page, so multiple media lookups can share a content read. */
  readMedia?(token: string, fileId: string): MediaReader;
  /** Optional independently writable media. Providers can instead persist media with the page commit. */
  writeMedia?(token: string, fileId: string, media: MediaBytes): Promise<{ id: string }>;
  createPage?(token: string, title: string, folderId?: string): Promise<Page>;
  commitOps?(token: string, fileId: string, baseRevisionId: string, ops: Op[], request: { sub: string | null; requestId: string }): Promise<Page>;
  adoptPage?(token: string, fileId: string): Promise<AdoptResult>;
  readForImport?(token: string, fileId: string, options: { dryRun: boolean; expectRevisionId?: string }): Promise<{
    page: Page;
    reviewedRevisionId: string;
    report: AdoptReport;
    untracked: ReadonlySet<string>;
    pendingSuggestions: number;
  }>;
};
