/** Browser helper: stamp the active site on editor API calls (#440). */
export function siteHeaders(siteId?: string | null, init?: HeadersInit): Headers {
  const headers = new Headers(init);
  if (siteId) headers.set("X-Pagefirst-Site", siteId);
  return headers;
}

export function siteFetch(siteId: string | null | undefined, input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { ...init, headers: siteHeaders(siteId, init.headers) });
}
