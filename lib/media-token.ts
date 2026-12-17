import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/** Google's Docs fetcher carries no session cookie, so it gets a short-lived signed URL instead (#353). */
export const MEDIA_TOKEN_TTL_SECONDS = 60;
const PURPOSE = "media-fetch:v1";

function key(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64");
  return Buffer.from(hkdfSync("sha256", bytes, Buffer.alloc(0), "pagefirst media fetch token v1", 32));
}

function mac(mediaId: string, ownerKey: string, expires: number): Buffer {
  return createHmac("sha256", key()).update(`${PURPOSE}|${mediaId}|${ownerKey}|${expires}`).digest();
}

/** `<owner>.<expires>.<signature>`, bound to one media id and one owner key. */
export function signMediaToken(mediaId: string, ownerKey: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + MEDIA_TOKEN_TTL_SECONDS;
  const owner = Buffer.from(ownerKey).toString("base64url");
  return `${owner}.${expires}.${mac(mediaId, ownerKey, expires).toString("base64url")}`;
}

/** The owner key the token was issued for, or null when it is malformed, expired, forged or for another id. */
export function verifyMediaToken(mediaId: string, token: string, now = Date.now()): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [owner, exp, sig] = parts;
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires * 1000 < now) return null;
  // A token minted far in the future is as bad as a long TTL.
  if (expires * 1000 > now + (MEDIA_TOKEN_TTL_SECONDS + 5) * 1000) return null;
  let ownerKey: string;
  try {
    ownerKey = Buffer.from(owner, "base64url").toString();
    const given = Buffer.from(sig, "base64url");
    const want = mac(mediaId, ownerKey, expires);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  } catch {
    return null;
  }
  return ownerKey;
}
