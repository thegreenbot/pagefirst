import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { createHash, randomInt } from "node:crypto";
import { databaseConfigured, query } from "@/lib/db/client";
import { isReservedPublishLabel } from "@/lib/publish/reserved-hosts";
import { deleteSitePage, putHost, putSiteAsset, putSitePage, r2Configured, siteObjectKey } from "@/lib/publish/r2";
import { pageUrl, purgeUrls } from "@/lib/publish/purge";
import { listMemorySitePages, memorySitePagesEnabled } from "@/lib/site/memory-pages";
import { siteForOwner } from "@/lib/site/theme-config";

/**
 * Public publishing to the caller's own site (#94). The site comes only from
 * the signed-in account, so a caller can never name, change or remove another
 * account's pages: every write lands under sites/<their siteId>/.
 */

const LABEL_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const DOMAIN = /^(?=.{1,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function publishDomain(): string | null {
  const value = process.env.PUBLISH_DOMAIN?.trim().toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
  return value && DOMAIN.test(value) ? value : null;
}

/** True when R2, the publish domain and Postgres are all configured. */
export function sitePublishingEnabled(): boolean {
  return r2Configured() && publishDomain() !== null && databaseConfigured();
}

function newLabel(): string {
  let label = "p";
  for (let i = 0; i < 9; i += 1) label += LABEL_ALPHABET[randomInt(LABEL_ALPHABET.length)];
  return label;
}

/** Active custom domains for a site, oldest verified first (matching canonical selection). */
async function activeCustomHostnames(siteId: string): Promise<string[]> {
  const rows = await query<{ hostname: string }>(
    "SELECT hostname FROM site_domains WHERE site_id = $1 AND status = 'active' ORDER BY verified_at, created_at, id",
    [siteId],
  );
  return rows.map((row) => row.hostname);
}

/** The site's hostname, assigning a random label the first time. */
export async function siteHostname(siteId: string): Promise<string> {
  const domain = publishDomain();
  if (!domain) throw new Error("PUBLISH_DOMAIN is not set");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [current] = await query<{ subdomain: string | null }>("SELECT subdomain FROM sites WHERE id = $1", [siteId]);
    if (!current) throw new Error("Site not found");
    if (current.subdomain) {
      if (isReservedPublishLabel(current.subdomain)) throw new Error("That site address is reserved.");
      return `${current.subdomain}.${domain}`;
    }
    try {
      await query("UPDATE sites SET subdomain = $2 WHERE id = $1 AND subdomain IS NULL", [siteId, newLabel()]);
    } catch (error) {
      // A label already taken by another site: try another.
      if ((error as { code?: string }).code !== "23505") throw error;
    }
  }
  throw new Error("Could not assign a site address");
}

/** The site's preferred public hostname: its canonical active custom domain, or its publish subdomain. */
export async function publicSiteHostname(siteId: string): Promise<string> {
  const [primary] = await activeCustomHostnames(siteId);
  return primary ?? (await siteHostname(siteId));
}

export type SitePublish = {
  html: string;
  csp: string;
  assets: { path: string; contentType: string; body: string | Uint8Array }[];
  /** Link header values for the page, e.g. the LCP image preload (#63). */
  preloads?: string[];
};

const digest = (...parts: (string | Uint8Array)[]) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part).update("\0");
  return hash.digest("hex");
};

/** What the site's folder already holds, by key (#63). */
async function knownFiles(siteId: string): Promise<Map<string, string>> {
  const rows = await query<{ key: string; sha256: string }>("SELECT key, sha256 FROM site_files WHERE site_id = $1", [siteId]);
  return new Map(rows.map((row) => [row.key, row.sha256]));
}

async function recordFile(siteId: string, key: string, sha256: string): Promise<void> {
  await query(
    `INSERT INTO site_files (site_id, key, sha256) VALUES ($1, $2, $3)
     ON CONFLICT (site_id, key) DO UPDATE SET sha256 = EXCLUDED.sha256, updated_at = now()`,
    [siteId, key, sha256],
  );
}

async function purgePageAcrossHosts(siteId: string, defaultHost: string, pagePath: string, customHosts?: string[]): Promise<void> {
  const extras = customHosts ?? (await activeCustomHostnames(siteId));
  const urls = [...new Set([pageUrl(defaultHost, pagePath), ...extras.map((host) => pageUrl(host, pagePath))])];
  await purgeUrls(urls);
}

/**
 * Writes one page (and its assets) to the owner's site and returns the page's
 * public URL. Files the site already holds with the same bytes are skipped, so
 * republishing an unchanged page uploads nothing (#63). Assets go up before
 * the page, so a page never links to a file that is not there yet.
 */
export async function publishToOwnSite(
  ownerSub: string,
  pagePath: string,
  page: SitePublish,
): Promise<{ siteId: string; url: string; uploaded: number }> {
  return publishToSite(await siteForOwner(ownerSub), pagePath, page);
}

/** The same, for a site already chosen: the caller's own, or an organization's they may publish to (#45). */
export async function publishToSite(siteId: string, pagePath: string, page: SitePublish): Promise<{ siteId: string; url: string; uploaded: number }> {
  const hostname = await siteHostname(siteId);
  const customHosts = await activeCustomHostnames(siteId);
  const primaryHost = customHosts[0] ?? hostname;
  const known = await knownFiles(siteId);
  let uploaded = 0;
  const put = async (key: string, sha256: string, write: () => Promise<unknown>) => {
    if (known.get(key) === sha256) return;
    await write();
    await recordFile(siteId, key, sha256);
    uploaded += 1;
  };
  await put(`host:${hostname}`, digest(siteId), () => putHost(hostname, siteId));
  for (const asset of page.assets) {
    await put(asset.path, digest(asset.contentType, asset.body), () => putSiteAsset(siteId, asset.path, asset.body, asset.contentType));
  }
  const link = (page.preloads ?? []).join(", ");
  await put(siteObjectKey(siteId, pagePath), digest(page.html, page.csp, link), () => putSitePage(siteId, pagePath, page.html, page.csp, link));
  // A republished page replaces what the edge cache holds for it on every active host.
  if (uploaded > 0) await purgePageAcrossHosts(siteId, hostname, pagePath, customHosts);
  return { siteId, url: pageUrl(primaryHost, pagePath), uploaded };
}

async function forgetPageFile(siteId: string, path: string): Promise<void> {
  await deleteSitePage(siteId, path);
  await query("DELETE FROM site_files WHERE site_id = $1 AND key = $2", [siteId, siteObjectKey(siteId, path)]);
}

/** Removes a published page from the site's folder and its records. Returns whether it was live. */
export async function unpublishFromSite(siteId: string, fileId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<boolean> {
  const [row] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3", [siteId, fileId, provider]);
  if (!row) return false;
  await forgetPageFile(siteId, row.path);
  await query("DELETE FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3", [siteId, fileId, provider]);
  await purgePageAcrossHosts(siteId, await siteHostname(siteId), row.path);
  return true;
}

/** Finds another page already published at `pagePath` within the same site (#450). */
export async function findPublishedPathConflict(
  siteId: string,
  pagePath: string,
  fileId: string,
  provider: ProviderId = GOOGLE_PROVIDER,
): Promise<{ fileId: string; provider: ProviderId } | null> {
  if (memorySitePagesEnabled()) {
    const match = listMemorySitePages(siteId, provider).find((row) => row.path === pagePath && row.fileId !== fileId);
    return match ? { fileId: match.fileId, provider: match.provider } : null;
  }
  if (!databaseConfigured()) return null;
  const [other] = await query<{ file_id: string; provider: ProviderId }>(
    "SELECT file_id, provider FROM site_pages WHERE site_id = $1 AND path = $2 AND (file_id <> $3 OR provider <> $4) LIMIT 1",
    [siteId, pagePath, fileId, provider],
  );
  return other ? { fileId: other.file_id, provider: other.provider } : null;
}

/** When a page is republished at a new path, the old file must not stay public. Call before recording the new path. */
export async function retireMovedPath(siteId: string, fileId: string, newPath: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<void> {
  const [row] = await query<{ path: string }>("SELECT path FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3", [siteId, fileId, provider]);
  if (!row || row.path === newPath) return;
  const [other] = await query("SELECT 1 FROM site_pages WHERE site_id = $1 AND path = $2 AND (file_id <> $3 OR provider <> $4)", [siteId, row.path, fileId, provider]);
  if (other) return;
  await forgetPageFile(siteId, row.path);
  await purgePageAcrossHosts(siteId, await siteHostname(siteId), row.path);
}
