/** Site ids are URL-safe tokens of 1–64 characters. */
export const SITE_ID = /^[\w-]{1,64}$/;

export function isSiteId(value: unknown): value is string {
  // "sample" is the in-memory sample library sentinel, not a publishable site (#440).
  return typeof value === "string" && value !== "sample" && SITE_ID.test(value);
}

/** Editor URL that keeps the active site in the query string (#440). */
export function editorHref(fileId: string, siteId?: string | null, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  if (siteId && isSiteId(siteId)) params.set("siteId", siteId);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  const query = params.toString();
  return `/edit/${encodeURIComponent(fileId)}${query ? `?${query}` : ""}`;
}
