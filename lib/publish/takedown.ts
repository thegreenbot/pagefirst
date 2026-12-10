import { query } from "@/lib/db/client";
import { deleteBlocked, putBlocked } from "@/lib/publish/r2";
import { purgeUrls } from "@/lib/publish/purge";

/**
 * Per-site kill switch. A system administrator switches a site off by writing
 * `blocked/<siteId>` to the bucket; the Worker checks it (cached for 30 seconds)
 * before serving anything, so every address of the site, the pagefirst.io one
 * and any custom domain, answers 403 "This site has been disabled" within about
 * half a minute, with no extra R2 read per request. Nothing is deleted: lifting
 * the block restores the site as it was.
 */

export class TakedownError extends Error {}

export type TakedownDeps = {
  /** The site a hostname or site id names, or null. */
  resolve(target: string): Promise<{ siteId: string; hostnames: string[] } | null>;
  block(siteId: string, reason: string): Promise<void>;
  unblock(siteId: string): Promise<void>;
  purge(urls: string[]): Promise<unknown>;
};

const defaultDeps: TakedownDeps = {
  async resolve(target) {
    const value = target.trim().toLowerCase();
    const domain = (process.env.PUBLISH_DOMAIN ?? "").trim().toLowerCase();
    const one = async (sql: string, params: string[]) => (await query<{ id: string }>(sql, params))[0]?.id;
    let siteId: string | undefined;
    if (domain && value.endsWith(`.${domain}`)) siteId = await one("SELECT id FROM sites WHERE subdomain = $1", [value.slice(0, -domain.length - 1)]);
    siteId ??= await one("SELECT site_id AS id FROM site_domains WHERE hostname = $1 AND status <> 'removed'", [value]);
    siteId ??= await one("SELECT id FROM sites WHERE id = $1", [target.trim()]);
    if (!siteId) return null;
    const [site] = await query<{ subdomain: string | null }>("SELECT subdomain FROM sites WHERE id = $1", [siteId]);
    const custom = await query<{ hostname: string }>("SELECT hostname FROM site_domains WHERE site_id = $1 AND status <> 'removed'", [siteId]);
    const hostnames = [...(site?.subdomain && domain ? [`${site.subdomain}.${domain}`] : []), ...custom.map((row) => row.hostname)];
    return { siteId, hostnames };
  },
  block: putBlocked,
  unblock: deleteBlocked,
  purge: purgeUrls,
};

/** Switches a site off. `target` is a hostname of the site or its site id. Returns the site and the addresses affected. */
export async function blockSite(target: string, reason: string, deps: TakedownDeps = defaultDeps): Promise<{ siteId: string; hostnames: string[] }> {
  if (!reason.trim()) throw new TakedownError("A reason is required.");
  const site = await deps.resolve(target);
  if (!site) throw new TakedownError("No site matches that address.");
  await deps.block(site.siteId, reason.trim());
  await deps.purge(site.hostnames.map((host) => `https://${host}/`));
  return site;
}

export async function unblockSite(target: string, deps: TakedownDeps = defaultDeps): Promise<{ siteId: string; hostnames: string[] }> {
  const site = await deps.resolve(target);
  if (!site) throw new TakedownError("No site matches that address.");
  await deps.unblock(site.siteId);
  return site;
}
