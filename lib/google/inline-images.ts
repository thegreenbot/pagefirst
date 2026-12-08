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

/** Hosts a Docs `contentUri` may point at. The Google token is never sent anywhere else. */
const IMAGE_HOSTS = ["googleusercontent.com", "google.com", "googleapis.com"];
const MAX_REDIRECTS = 3;

export function isGoogleImageUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    return IMAGE_HOSTS.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

/** Reads a body, giving up as soon as it passes the cap. */
async function readCapped(res: Response): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BYTES) return null;
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Fetches image bytes from a Docs `contentUri` with the caller's Google token.
 * Only https Google image hosts are fetched, every redirect hop is checked the
 * same way, and the body is read with a size cap. Returns null when the URI is
 * refused, gone, unauthorized, too large, or not image bytes.
 */
export async function fetchInlineImageBytes(
  token: string,
  contentUri: string,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  let target = contentUri;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isGoogleImageUrl(target)) return null;
    const res = await fetch(target, {
      method: "GET",
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      try {
        target = new URL(next, target).toString();
      } catch {
        return null;
      }
      continue;
    }
    if (!res.ok) return null;
    const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!mime.startsWith("image/")) return null;
    const bytes = await readCapped(res);
    if (!bytes || bytes.byteLength === 0) return null;
    return { mime, bytes };
  }
  return null;
}
