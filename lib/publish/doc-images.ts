import { contentUriFor, fetchInlineImageBytes } from "@/lib/google/inline-images";
import { cacheMedia, readMedia } from "@/lib/media";
import type { DocsDocument } from "@/lib/page/types";
import { imageIds } from "@/lib/publish/images";
import type { Page } from "@/lib/page/types";

export type MediaBytes = { mime: string; bytes: Uint8Array };

/**
 * Resolves image bytes for publish and editor preview (#245): media store first,
 * then Docs inline-object `contentUri`. Successful Doc fetches are cached under
 * the inline object id so `/api/media/<id>` can serve them.
 */
export function docImageReader(options: {
  token: string | null | undefined;
  /** Loads the Doc once, when a media-store miss needs a contentUri. */
  loadDoc: () => Promise<DocsDocument>;
  ownerKey?: string;
}): (id: string) => Promise<MediaBytes | null> {
  let docPromise: Promise<DocsDocument> | null = null;
  const doc = () => (docPromise ??= options.loadDoc());

  return async (id: string) => {
    const stored = await readMedia(id, options.ownerKey && options.ownerKey !== "local" ? options.ownerKey : undefined);
    if (stored) return stored;
    if (!options.token) return null;
    const uri = contentUriFor(await doc(), id);
    if (!uri) return null;
    const fetched = await fetchInlineImageBytes(options.token, uri);
    if (!fetched) return null;
    try {
      await cacheMedia(id, fetched.bytes, fetched.mime, options.ownerKey ?? "local");
    } catch {
      // Cache is best-effort; publish can still use the fetched bytes.
    }
    return fetched;
  };
}

/** Warm the media cache for Doc inline images so the editor preview can load them. */
export async function cacheDocImages(page: Page, token: string, loadDoc: () => Promise<DocsDocument>, ownerKey = "local"): Promise<void> {
  const read = docImageReader({ token, loadDoc, ownerKey });
  await Promise.all(imageIds(page).map((id) => read(id)));
}
