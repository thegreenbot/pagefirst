import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * Short-lived signed fetch tokens for `/api/media/[id]` (#353). Google's servers
 * fetch the URL passed to `insertInlineImage` with no session cookie, so a live
 * commit appends `?o=<owner key>&e=<expiry>&s=<signature>`. The signature covers
 * the media id, the owner key and the expiry, so a token opens exactly one image
 * for at most `MEDIA_TOKEN_TTL_SECONDS`.
 */
export const MEDIA_TOKEN_TTL_SECONDS = 60;

function key(): Buffer | null {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const base = Buffer.from(raw, "base64");
  if (base.length !== 32) return null;
  return Buffer.from(hkdfSync("sha256", base, Buffer.alloc(0), "pagefirst media fetch token v1", 32));
}

function sign(secret: Buffer, id: string, owner: string, expires: number): string {
  return createHmac("sha256", secret).update(`${id}\n${owner}\n${expires}`).digest("base64url");
}

/** Query string (with leading `?`) that lets Google fetch `id` for the next minute. */
export function signMediaQuery(id: string, owner: string, now = Date.now()): string {
  const secret = key();
  if (!secret) throw new Error("Live commit cannot insert images: TOKEN_ENCRYPTION_KEY is not set, so Google cannot be given a fetch token");
  const expires = Math.floor(now / 1000) + MEDIA_TOKEN_TTL_SECONDS;
  return `?${new URLSearchParams({ o: owner, e: String(expires), s: sign(secret, id, owner, expires) })}`;
}

/** The owner key a valid token grants access under, or null. */
export function verifyMediaToken(id: string, params: URLSearchParams, now = Date.now()): string | null {
  const secret = key();
  const owner = params.get("o");
  const expires = Number(params.get("e"));
  const given = params.get("s");
  if (!secret || !owner || !given || !Number.isInteger(expires)) return null;
  const nowSeconds = Math.floor(now / 1000);
  if (expires < nowSeconds || expires > nowSeconds + MEDIA_TOKEN_TTL_SECONDS) return null;
  const expected = Buffer.from(sign(secret, id, owner, expires));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? owner : null;
}
