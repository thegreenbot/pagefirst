/**
 * Host helpers shared by the app and the Cloudflare Worker (`lib/publish/reserved-hosts.ts`
 * imports this file via a relative path, so it must stay free of Node and Next imports).
 */

export type HostEnv = {
  APP_URL?: string;
  PUBLISH_DOMAIN?: string;
  RESERVED_DOMAINS?: string;
  RESERVED_LABELS?: string;
  [key: string]: string | undefined;
};

export function hostnameFrom(host: string): string {
  const value = host.trim().toLowerCase().replace(/\.$/, "");
  if (!value) return "";
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end === -1 ? value : value.slice(1, end);
  }
  return (value.split(":")[0] ?? "").toLowerCase();
}

/** An http(s) origin with no path, or null when the value is blank or not a URL. */
export function originFromEnv(value: string | undefined): string | null {
  const trimmed = value?.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function appOrigin(env: HostEnv = process.env): string | null {
  return originFromEnv(env.APP_URL);
}

export function normalizePath(pathname: string): string {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) return "/";
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "") || "/";
  return pathname;
}

export function editorEntryUrl(origin: string, google?: string): URL {
  const url = new URL("/", origin);
  if (google) url.searchParams.set("google", google);
  return url;
}
