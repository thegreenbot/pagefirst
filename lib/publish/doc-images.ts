import type { MediaReader } from "@/lib/content/provider";
import { cacheMedia, readMedia } from "@/lib/media";
import { imageIds } from "@/lib/publish/images";
import type { Page } from "@/lib/page/types";

/** Resolves image bytes from Pagefirst's media store, then the source document. */
export function contentImageReader(options: { readSource?: MediaReader; ownerKey?: string }): MediaReader {
  return async (id) => {
    const stored = await readMedia(id, options.ownerKey && options.ownerKey !== "local" ? options.ownerKey : undefined);
    if (stored) return stored;
    const fetched = await options.readSource?.(id);
    if (!fetched) return null;
    try {
      await cacheMedia(id, fetched.bytes, fetched.mime, options.ownerKey ?? "local");
    } catch {
      // Cache is best-effort; publish can still use the fetched bytes.
    }
    return fetched;
  };
}

/** Warm the media cache for embedded images so the editor preview can load them. */
export async function cacheContentImages(page: Page, readSource?: MediaReader, ownerKey = "local"): Promise<void> {
  const read = contentImageReader({ readSource, ownerKey });
  await Promise.all(imageIds(page).map((id) => read(id)));
}
