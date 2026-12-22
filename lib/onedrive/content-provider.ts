import type { ContentMetadata, ContentProvider, MediaBytes, MediaReader } from "@/lib/content/provider";
import { slugify } from "@/lib/content/slug";
import { pageTitle, type Page } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { toServiceError, upstreamStatus } from "@/lib/service/upstream";
import type { OneDriveClient } from "./client";
import { parseDocx, type ParsedDocxMedia } from "./docx";

function redactToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[redacted]");
}

/**
 * Maps OneDrive/Graph errors to Pagefirst `ServiceError`.
 * HTTP 412 (ETag precondition failed) and 423 (locked) map explicitly to `conflict`.
 */
export function mapOneDriveError(err: unknown, fallback: string, token = ""): ServiceError {
  if (err instanceof ServiceError) return err;
  const status = upstreamStatus(err);
  if (status === 412 || status === 423) {
    const raw = err instanceof Error && err.message ? err.message : fallback;
    return new ServiceError("conflict", redactToken(raw, token));
  }
  return toServiceError(err, fallback, (text) => redactToken(text, token));
}

export type OneDriveContentMetadata = ContentMetadata & {
  /** OneDrive item ETag mapped as the Pagefirst revisionId. */
  revisionId: string;
};

export type OneDriveReadPageResult = {
  page: Page;
  pendingSuggestions: number;
  readMedia: MediaReader;
  revisionId: string;
  title: string;
};

export type OneDriveContentProvider = Omit<ContentProvider, "metadata" | "readPage" | "readMedia"> & {
  metadata(token: string, itemId: string): Promise<OneDriveContentMetadata>;
  readPage(token: string, itemId: string): Promise<OneDriveReadPageResult>;
  readMedia(token: string, fileId: string): MediaReader;
};

export function oneDriveContentProvider(client: OneDriveClient): OneDriveContentProvider {
  const mediaCache = new Map<string, Map<string, ParsedDocxMedia>>();

  const readerFor = (token: string, fileId: string): MediaReader => async (mediaId): Promise<MediaBytes | null> => {
    let itemMedia = mediaCache.get(fileId);
    if (!itemMedia) {
      try {
        const downloaded = await client.downloadContent(token, fileId);
        const parsed = parseDocx(downloaded.bytes, {
          fileId,
          revisionId: downloaded.eTag,
          path: slugify(fileId),
        });
        itemMedia = parsed.media;
        mediaCache.set(fileId, itemMedia);
      } catch (err) {
        throw mapOneDriveError(err, "Could not read OneDrive media.", token);
      }
    }
    const found = itemMedia.get(mediaId);
    if (!found) return null;
    return { mime: found.contentType, bytes: found.bytes };
  };

  return {
    async listPages(token, folderIds) {
      try {
        const items =
          folderIds && folderIds.length > 0
            ? (await Promise.all(folderIds.map((folderId) => client.listItems(token, folderId)))).flat()
            : await client.listItems(token);
        return items.map((item) => ({
          fileId: item.id,
          title: item.name,
          path: slugify(item.name.replace(/\.docx$/i, "")),
          revisionId: item.eTag,
          ...(item.modifiedTime ? { modifiedTime: item.modifiedTime } : {}),
        }));
      } catch (err) {
        throw mapOneDriveError(err, "Could not list OneDrive items.", token);
      }
    },

    async metadata(token, itemId) {
      try {
        const meta = await client.getItemMeta(token, itemId);
        return {
          modifiedTime: meta.modifiedTime,
          modifiedBy: null,
          revisionId: meta.eTag,
        };
      } catch (err) {
        throw mapOneDriveError(err, "Could not read OneDrive item metadata.", token);
      }
    },

    async readPage(token, itemId) {
      try {
        const [meta, downloaded] = await Promise.all([
          client.getItemMeta(token, itemId),
          client.downloadContent(token, itemId),
        ]);
        const parsed = parseDocx(downloaded.bytes, {
          fileId: itemId,
          revisionId: downloaded.eTag,
          path: slugify(meta.name.replace(/\.docx$/i, "")),
        });
        mediaCache.set(itemId, parsed.media);
        return {
          page: parsed.page,
          pendingSuggestions: 0,
          readMedia: readerFor(token, itemId),
          revisionId: downloaded.eTag,
          title: pageTitle(parsed.page),
        };
      } catch (err) {
        throw mapOneDriveError(err, "Could not read OneDrive page.", token);
      }
    },

    readMedia: (token, fileId) => readerFor(token, fileId),
  };
}
