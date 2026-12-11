import { recordAudit } from "@/lib/audit";
import { query } from "@/lib/db/client";
import { deleteThrottled, listThrottled, putThrottled } from "@/lib/publish/r2";
import type { Plan } from "@/lib/tenant/plans";
import { planForSite } from "@/lib/tenant/orgs";

/**
 * Per-site request ceiling (see runbooks/request-ceiling.md). Every 10 minutes
 * a job reads Cloudflare's own request counts per hostname for the last 24
 * hours (one GraphQL call for all sites, so counting costs nothing per request)
 * and writes `throttled/<siteId>` for sites over their ceiling. The Worker
 * answers those with a cached 503 and no R2 reads.
 */

export type CeilingRule = {
  /** Requests per rolling 24 hours before the rule acts; null means no ceiling. */
  daily: number | null;
  /** "throttle" stops serving at the ceiling; "alert" only reports, and throttles at `hardMultiplier` times the ceiling. */
  mode: "throttle" | "alert";
  hardMultiplier: number;
};

export const DEFAULT_RULES: Record<Plan, CeilingRule> = {
  free: { daily: 300_000, mode: "throttle", hardMultiplier: 1 },
  pro: { daily: 1_500_000, mode: "alert", hardMultiplier: 5 },
  team: { daily: 3_000_000, mode: "alert", hardMultiplier: 5 },
  enterprise: { daily: null, mode: "alert", hardMultiplier: 5 },
};

/** Requests per day across all free sites before the largest are throttled. */
export const DEFAULT_GLOBAL_FREE_DAILY = 1_000_000;
/** A throttled site is released once its trailing-24h count falls below this share of its ceiling. */
export const RELEASE_BELOW = 0.8;

function envNumber(name: string): number | null | undefined {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw === "unlimited") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/** The rule for a plan, with PAGEFIRST_CEILING_<PLAN>_DAILY ("unlimited" allowed) overriding the default. */
export function ruleFor(plan: Plan): CeilingRule {
  const override = envNumber(`PAGEFIRST_CEILING_${plan.toUpperCase()}_DAILY`);
  return override === undefined ? DEFAULT_RULES[plan] : { ...DEFAULT_RULES[plan], daily: override };
}

export function globalFreeDaily(): number {
  return envNumber("PAGEFIRST_CEILING_GLOBAL_FREE_DAILY") ?? DEFAULT_GLOBAL_FREE_DAILY;
}

export type SiteUsage = { siteId: string; plan: Plan; requests: number };
export type CeilingDecision = {
  throttle: { siteId: string; reason: string }[];
  release: string[];
  alert: { siteId: string; requests: number; ceiling: number }[];
};

/** Pure decision: who to throttle, release or alert, given 24h counts and who is already throttled. */
export function decide(usage: SiteUsage[], throttled: Set<string>, rule: (plan: Plan) => CeilingRule = ruleFor, globalFree = globalFreeDaily()): CeilingDecision {
  const out: CeilingDecision = { throttle: [], release: [], alert: [] };
  const counts = new Map(usage.map((u) => [u.siteId, u]));
  const stay = new Set<string>();
  const willThrottle = new Map<string, string>();

  for (const site of usage) {
    const r = rule(site.plan);
    if (r.daily === null) continue;
    const hard = r.mode === "throttle" ? r.daily : r.daily * r.hardMultiplier;
    if (site.requests > hard) willThrottle.set(site.siteId, `${site.requests} requests in 24h, ceiling ${hard}`);
    else if (r.mode === "alert" && site.requests > r.daily) out.alert.push({ siteId: site.siteId, requests: site.requests, ceiling: r.daily });
  }

  // Shared budget for free sites: throttle the busiest until the rest fit.
  const free = usage.filter((u) => u.plan === "free" && !willThrottle.has(u.siteId)).sort((a, b) => b.requests - a.requests);
  let total = free.reduce((sum, u) => sum + u.requests, 0);
  for (const site of free) {
    if (total <= globalFree) break;
    willThrottle.set(site.siteId, `free-site budget: ${site.requests} requests in 24h while all free sites sent ${total} (budget ${globalFree})`);
    total -= site.requests;
  }

  for (const [siteId, reason] of willThrottle) {
    if (throttled.has(siteId)) stay.add(siteId);
    else out.throttle.push({ siteId, reason });
  }
  for (const siteId of throttled) {
    if (stay.has(siteId)) continue;
    const site = counts.get(siteId);
    const r = site ? rule(site.plan) : null;
    const limit = r?.daily == null ? null : r.mode === "throttle" ? r.daily : r.daily * r.hardMultiplier;
    // Unknown site (no traffic in the window) or comfortably under its ceiling: release.
    if (!site || limit === null || site.requests < limit * RELEASE_BELOW) {
      if (site && site.plan === "free" && total + site.requests > globalFree * RELEASE_BELOW) continue;
      out.release.push(siteId);
    }
  }
  return out;
}

const ANALYTICS = "https://api.cloudflare.com/client/v4/graphql";

/** Requests per hostname over the last 24 hours, from the zone's Cloudflare analytics. */
export async function requestsByHost(now = new Date(), fetchImpl: typeof fetch = fetch): Promise<Map<string, number>> {
  const zone = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  if (!zone || !token) throw new Error("CLOUDFLARE_ZONE_ID and CLOUDFLARE_ANALYTICS_TOKEN are required");
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const gql = `query($zone: String!, $since: Time!, $until: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) {
      httpRequestsAdaptiveGroups(limit: 10000, orderBy: [count_DESC], filter: { datetime_geq: $since, datetime_leq: $until }) {
        count dimensions { clientRequestHTTPHost }
      }
    } }
  }`;
  const response = await fetchImpl(ANALYTICS, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: gql, variables: { zone, since, until: now.toISOString() } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Cloudflare analytics answered ${response.status}`);
  const payload = (await response.json()) as { errors?: unknown[] | null; data?: { viewer?: { zones?: { httpRequestsAdaptiveGroups?: { count: number; dimensions: { clientRequestHTTPHost: string } }[] }[] } } };
  if (payload.errors?.length) throw new Error("Cloudflare analytics returned errors");
  const counts = new Map<string, number>();
  for (const group of payload.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? []) {
    const host = group.dimensions.clientRequestHTTPHost.toLowerCase();
    counts.set(host, (counts.get(host) ?? 0) + group.count);
  }
  return counts;
}

/** Folds per-host counts into per-site usage: a site's pagefirst.io host and custom domains add up. */
export async function usageBySite(hostCounts: Map<string, number>): Promise<SiteUsage[]> {
  const domain = (process.env.PUBLISH_DOMAIN ?? "").trim().toLowerCase();
  const rows = await query<{ site_id: string; host: string }>(
    `SELECT id AS site_id, subdomain || '.' || $1 AS host FROM sites WHERE subdomain IS NOT NULL
     UNION ALL SELECT site_id, hostname AS host FROM site_domains WHERE status <> 'removed'`,
    [domain],
  );
  const totals = new Map<string, number>();
  for (const row of rows) {
    const count = hostCounts.get(row.host.toLowerCase());
    if (count) totals.set(row.site_id, (totals.get(row.site_id) ?? 0) + count);
  }
  const usage: SiteUsage[] = [];
  for (const [siteId, requests] of totals) usage.push({ siteId, plan: await planForSite(siteId), requests });
  return usage;
}

export type CeilingRun = { throttled: string[]; released: string[]; alerts: CeilingDecision["alert"]; sites: number };

/** One pass of the job. Safe to run repeatedly; each run only changes markers that differ from the decision. */
export async function runCeilingJob(): Promise<CeilingRun> {
  const usage = await usageBySite(await requestsByHost());
  const current = new Set(await listThrottled());
  const decision = decide(usage, current);
  for (const { siteId, reason } of decision.throttle) {
    await putThrottled(siteId, reason);
    await recordAudit({ event: "site.throttled", outcome: "ok", siteId, pagePath: reason.slice(0, 200), actorKey: "ceiling-job" });
  }
  for (const siteId of decision.release) {
    await deleteThrottled(siteId);
    await recordAudit({ event: "site.unthrottled", outcome: "ok", siteId, actorKey: "ceiling-job" });
  }
  for (const alert of decision.alert) {
    console.error(JSON.stringify({ level: "warn", type: "site_ceiling_alert", ...alert }));
  }
  return { throttled: decision.throttle.map((t) => t.siteId), released: decision.release, alerts: decision.alert, sites: usage.length };
}
