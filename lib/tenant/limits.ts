import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { query, transaction } from "@/lib/db/client";
import { gatingEnabled, type Plan } from "./plans";
import { planForSite } from "./orgs";

/**
 * Numeric plan limits (#195). They apply only on the hosted service
 * (PAGEFIRST_EDITION=hosted); a self-hosted install is unlimited. Previews are
 * never counted, and republishing an already-live page does not take a new slot.
 */
export const LIMIT_KEYS = ["livePages", "publishesPerDay"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/** `null` means unlimited (enterprise limits are set per contract). */
const LIMITS: Record<Plan, Record<LimitKey, number | null>> = {
  free: { livePages: 10, publishesPerDay: 20 },
  pro: { livePages: 250, publishesPerDay: 500 },
  team: { livePages: 2000, publishesPerDay: 2500 },
  enterprise: { livePages: null, publishesPerDay: null },
};

const ENV_NAMES: Record<LimitKey, string> = { livePages: "LIVE_PAGES", publishesPerDay: "PUBLISHES_PER_DAY" };

/** The limit for a plan; `PAGEFIRST_LIMIT_<PLAN>_<KEY>` overrides it (a number, or "unlimited"). */
export function limitFor(plan: Plan, key: LimitKey): number | null {
  const raw = process.env[`PAGEFIRST_LIMIT_${plan.toUpperCase()}_${ENV_NAMES[key]}`]?.trim().toLowerCase();
  if (raw === "unlimited") return null;
  if (raw && /^\d+$/.test(raw)) return Number(raw);
  return LIMITS[plan][key];
}

export type PublishUsage = { plan: Plan; livePages: number; publishesToday: number; limits: { livePages: number | null; publishesPerDay: number | null } };

/** What an organization's site has used, for the editor's meter and for enforcement. */
export async function publishUsage(siteId: string): Promise<PublishUsage> {
  const plan = await planForSite(siteId);
  const [pages, runs] = await Promise.all([
    query<{ n: string }>(
      "SELECT count(*) AS n FROM site_pages WHERE site_id IN (SELECT id FROM sites WHERE org_id = (SELECT org_id FROM sites WHERE id = $1))",
      [siteId],
    ),
    query<{ n: string }>(
      `SELECT count(*) AS n FROM publish_reservations
        WHERE at > now() - interval '24 hours'
          AND org_id = (SELECT org_id FROM sites WHERE id = $1)`,
      [siteId],
    ),
  ]);
  return {
    plan,
    livePages: Number(pages[0]?.n ?? 0),
    publishesToday: Number(runs[0]?.n ?? 0),
    limits: { livePages: limitFor(plan, "livePages"), publishesPerDay: limitFor(plan, "publishesPerDay") },
  };
}

export class PublishLimitError extends Error {
  readonly status = 402;
  readonly code = "plan_limit";
  constructor(readonly limit: LimitKey, readonly max: number, readonly plan: Plan) {
    super(
      limit === "livePages"
        ? `Your ${plan} plan includes ${max} published pages. Unpublish a page or upgrade to publish more.`
        : `Your ${plan} plan includes ${max} publishes per day. Try again later or upgrade for a higher limit.`,
    );
    this.name = "PublishLimitError";
  }
}

/**
 * Reserves one publish for the site's organization, or throws
 * PublishLimitError. The check and the insert run under a per-organization
 * lock, so concurrent publishes cannot pass the limit together. A page that is
 * already live never counts as a new page. Returns a release function to call
 * when the publish fails after the reservation. Does nothing unless limits apply.
 */
export async function reservePublish(siteId: string, fileId: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<() => Promise<void>> {
  if (!gatingEnabled()) return async () => undefined;
  const plan = await planForSite(siteId);
  const maxPerDay = limitFor(plan, "publishesPerDay");
  const maxPages = limitFor(plan, "livePages");
  const id = await transaction(async (client) => {
    const org = await client.query<{ org_id: string | null }>("SELECT org_id FROM sites WHERE id = $1", [siteId]);
    const orgId = org.rows[0]?.org_id ?? siteId;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`publish:${orgId}`]);
    if (maxPerDay !== null) {
      const runs = await client.query<{ n: string }>("SELECT count(*) AS n FROM publish_reservations WHERE org_id = $1 AND at > now() - interval '24 hours'", [orgId]);
      if (Number(runs.rows[0]?.n ?? 0) >= maxPerDay) throw new PublishLimitError("publishesPerDay", maxPerDay, plan);
    }
    if (maxPages !== null) {
      const pages = await client.query<{ n: string }>("SELECT count(*) AS n FROM site_pages WHERE site_id IN (SELECT id FROM sites WHERE org_id = $1)", [orgId]);
      if (Number(pages.rows[0]?.n ?? 0) >= maxPages) {
        const already = await client.query("SELECT 1 FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3", [siteId, fileId, provider]);
        if (!already.rows[0]) throw new PublishLimitError("livePages", maxPages, plan);
      }
    }
    const row = await client.query<{ id: string }>("INSERT INTO publish_reservations (org_id, site_id, file_id) VALUES ($1, $2, $3) RETURNING id", [orgId, siteId, fileId]);
    return row.rows[0].id;
  });
  return async () => {
    await query("DELETE FROM publish_reservations WHERE id = $1", [id]).catch(() => undefined);
  };
}
