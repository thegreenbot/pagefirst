import type { DocsDocument } from "@/lib/page/types";

/** Same cap as the media store (#18): refuse oversized Doc images. */
const MAX_BYTES = 2_000_000;

/** Short-lived image URL for a Docs inline object, if the Doc has one. */
export function contentUriFor(doc: DocsDocument, inlineObjectId: string): string | null {
  const uri = doc.inlineObjects?.[inlineObjectId]?.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri;
  return uri && uri.length > 0 ? uri : null;
}

/** Alt text from the embedded object, when Docs has a description or title. */
export function inlineObjectAlt(doc: DocsDocument, inlineObjectId: string): string {
  const embedded = doc.inlineObjects?.[inlineObjectId]?.inlineObjectProperties?.embeddedObject;
  const alt = embedded?.description?.trim() || embedded?.title?.trim() || "";
  return alt;
}

/**
 * Fetches image bytes from a Docs `contentUri` with the caller's Google token.
 * Returns null when the URI is gone, unauthorized, too large, or not image bytes.
 */
export async function fetchInlineImageBytes(
  token: string,
  contentUri: string,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const res = await fetch(contentUri, {
    method: "GET",
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
    redirect: "follow",
  });
  if (!res.ok) return null;
  const mime = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
  const buffer = new Uint8Array(await res.arrayBuffer());
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) return null;
  return { mime, bytes: buffer };
}
