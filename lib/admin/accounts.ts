import { query } from "@/lib/db/client";
import { limitFor } from "@/lib/tenant/limits";
import { personalOrgId, ROLES, type Role } from "@/lib/tenant/orgs";
import { isPlan, type Plan } from "@/lib/tenant/plans";

/**
 * System-admin read models for accounts (#387). Never queries credential or
 * token tables (google_tokens, sessions, api_keys, oauth_*, scim_tokens) and
 * never selects site_domains.verification_token.
 */

const PLAN_RANK: Record<Plan, number> = {
  free: 0,
  pro: 1,
  team: 2,
  enterprise: 3,
};

const STATUS_PRIORITY: Record<string, number> = {
  active: 4,
  trialing: 3,
  past_due: 2,
  canceled: 1,
};

export const DEFAULT_ACCOUNTS_LIMIT = 25;
export const MAX_ACCOUNTS_LIMIT = 100;

export type AdminAccountOrg = {
  id: string;
  name: string;
  plan: Plan;
  role: Role;
  seatCount: number;
  billingStatus: string | null;
  currentPeriodEnd: string | null;
  inGracePeriod: boolean;
};

export type AdminAccountPersonalOrg = {
  id: string;
  plan: Plan;
  status: string | null;
  seatCount: number;
};

export type AdminAccountSummary = {
  sub: string;
  email: string | null;
  plan: Plan;
  subscriptionStatus: string | null;
  inGracePeriod: boolean;
  personalOrg: AdminAccountPersonalOrg | null;
  orgs: AdminAccountOrg[];
  siteCount: number;
  createdAt: string;
  lastSeenAt: string;
};

export type AdminAccountsResult = {
  accounts: AdminAccountSummary[];
  total: number;
  limit: number;
  offset: number;
};

/** Escapes PostgreSQL LIKE/ILIKE metacharacters (`\`, `%`, `_`). */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

function parseIntParam(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

/** Parses bounded `limit` and `offset` query params, falling back cleanly on non-numeric values. */
export function parsePagination(
  url: URL,
  defaultLimit = DEFAULT_ACCOUNTS_LIMIT,
  maxLimit = MAX_ACCOUNTS_LIMIT,
): { limit: number; offset: number } {
  const safeMax = Math.max(1, Math.trunc(maxLimit));
  const safeDefault = Math.min(Math.max(1, Math.trunc(defaultLimit)), safeMax);
  const rawLimit = parseIntParam(url.searchParams.get("limit"), safeDefault);
  const rawOffset = parseIntParam(url.searchParams.get("offset"), 0);
  return {
    limit: Math.min(Math.max(rawLimit, 1), safeMax),
    offset: Math.max(rawOffset, 0),
  };
}

function asPlan(value: string): Plan {
  return isPlan(value) ? value : "free";
}

function asRole(value: string): Role {
  return (ROLES as readonly string[]).includes(value) ? (value as Role) : "viewer";
}

function highestPlan(orgs: AdminAccountOrg[]): Plan {
  let best: Plan = "free";
  for (const org of orgs) {
    if (PLAN_RANK[org.plan] > PLAN_RANK[best]) best = org.plan;
  }
  return best;
}

function primarySubscriptionStatus(orgs: AdminAccountOrg[]): string | null {
  const billed = orgs.filter((org) => org.billingStatus !== null);
  if (billed.length === 0) return null;
  billed.sort((a, b) => {
    const planDiff = PLAN_RANK[b.plan] - PLAN_RANK[a.plan];
    if (planDiff !== 0) return planDiff;
    const statusDiff = (STATUS_PRIORITY[b.billingStatus ?? ""] ?? 0) - (STATUS_PRIORITY[a.billingStatus ?? ""] ?? 0);
    if (statusDiff !== 0) return statusDiff;
    return a.id.localeCompare(b.id);
  });
  return billed[0]!.billingStatus;
}

type UserListRow = {
  sub: string;
  email: string | null;
  created_at: Date;
  last_seen_at: Date;
  site_count: number;
};

type AccountOrgRow = {
  sub: string;
  org_id: string;
  org_name: string;
  org_plan: string;
  role: string;
  billing_status: string | null;
  current_period_end: Date | null;
  seat_count: number;
  has_domain_grace: boolean;
};

/** Paginated, searchable list of accounts with plans, org memberships, billing state and site counts. */
export async function listAdminAccounts(input: {
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<AdminAccountsResult> {
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_ACCOUNTS_LIMIT), 1), MAX_ACCOUNTS_LIMIT);
  const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
  const trimmedQ = input.q?.trim() ?? "";
  const pattern = trimmedQ ? `%${escapeLike(trimmedQ)}%` : null;

  const [countRows, userRows] = await Promise.all([
    query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM users u
        WHERE ($1::text IS NULL OR u.email ILIKE $1 ESCAPE '\\' OR u.sub ILIKE $1 ESCAPE '\\')`,
      [pattern],
    ),
    query<UserListRow>(
      `SELECT u.sub, u.email, u.created_at, u.last_seen_at,
              (SELECT count(DISTINCT s.id)::integer
                 FROM sites s
                WHERE s.owner_sub = u.sub
                   OR s.org_id IN (SELECT m.org_id FROM org_members m WHERE m.sub = u.sub)) AS site_count
         FROM users u
        WHERE ($1::text IS NULL OR u.email ILIKE $1 ESCAPE '\\' OR u.sub ILIKE $1 ESCAPE '\\')
        ORDER BY u.created_at DESC, u.sub ASC
        LIMIT $2 OFFSET $3`,
      [pattern, limit, offset],
    ),
  ]);

  const total = Number(countRows[0]?.n ?? 0);
  if (userRows.length === 0) {
    return { accounts: [], total, limit, offset };
  }

  const subs = userRows.map((row) => row.sub);
  const orgRows = await query<AccountOrgRow>(
    `SELECT m.sub,
            o.id AS org_id,
            o.name AS org_name,
            o.plan AS org_plan,
            m.role,
            b.status AS billing_status,
            b.current_period_end,
            (SELECT count(*)::integer FROM org_members om WHERE om.org_id = o.id AND om.role <> 'viewer') AS seat_count,
            EXISTS (
              SELECT 1
                FROM site_domains d
                JOIN sites s ON s.id = d.site_id
               WHERE s.org_id = o.id
                 AND d.status <> 'removed'
                 AND d.grace_until > now()
            ) AS has_domain_grace
       FROM org_members m
       JOIN organizations o ON o.id = m.org_id
       LEFT JOIN org_billing b ON b.org_id = o.id
      WHERE m.sub = ANY($1::text[])
      ORDER BY o.created_at ASC, o.id ASC`,
    [subs],
  );

  const orgsBySub = new Map<string, AdminAccountOrg[]>();
  for (const row of orgRows) {
    const org: AdminAccountOrg = {
      id: row.org_id,
      name: row.org_name,
      plan: asPlan(row.org_plan),
      role: asRole(row.role),
      seatCount: Number(row.seat_count),
      billingStatus: row.billing_status,
      currentPeriodEnd: row.current_period_end ? row.current_period_end.toISOString() : null,
      inGracePeriod: row.billing_status === "past_due" || Boolean(row.has_domain_grace),
    };
    const list = orgsBySub.get(row.sub);
    if (list) list.push(org);
    else orgsBySub.set(row.sub, [org]);
  }

  const accounts: AdminAccountSummary[] = userRows.map((user) => {
    const pOrgId = personalOrgId(user.sub);
    const rawOrgs = orgsBySub.get(user.sub) ?? [];
    const orgs = [...rawOrgs].sort((a, b) => Number(b.id === pOrgId) - Number(a.id === pOrgId));
    const personal = orgs.find((org) => org.id === pOrgId) ?? null;
    return {
      sub: user.sub,
      email: user.email,
      plan: highestPlan(orgs),
      subscriptionStatus: primarySubscriptionStatus(orgs),
      inGracePeriod: orgs.some((org) => org.inGracePeriod),
      personalOrg: personal
        ? {
            id: personal.id,
            plan: personal.plan,
            status: personal.billingStatus,
            seatCount: personal.seatCount,
          }
        : null,
      orgs,
      siteCount: Number(user.site_count),
      createdAt: user.created_at.toISOString(),
      lastSeenAt: user.last_seen_at.toISOString(),
    };
  });

  return { accounts, total, limit, offset };
}

const ACCOUNT_SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Validates a target account `sub` path parameter. */
export function isValidAccountSub(sub: string): boolean {
  return ACCOUNT_SUB_RE.test(sub);
}

/**
 * Stripe Dashboard URL for a customer id. Uses the `/test/` prefix iff
 * `STRIPE_SECRET_KEY` starts with `sk_test_`; never exposes the key itself.
 */
export function stripeCustomerDashboardUrl(customerId: string): string {
  const prefix = process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") ? "test/" : "";
  return `https://dashboard.stripe.com/${prefix}customers/${encodeURIComponent(customerId)}`;
}

export type AdminAccountBilling = {
  stripeCustomerId: string;
  stripeCustomerUrl: string;
  stripeSubscriptionId: string | null;
  status: string | null;
  plan: string | null;
  billingInterval: string | null;
  seats: number | null;
  currentPeriodEnd: string | null;
};

export type AdminAccountUsage = {
  livePages: number;
  maxLivePages: number | null;
  publishesToday: number;
  maxPublishesPerDay: number | null;
};

export type AdminAccountDetailOrg = {
  id: string;
  name: string;
  isPersonal: boolean;
  role: Role;
  plan: Plan;
  seatCount: number;
  billing: AdminAccountBilling | null;
  usage: AdminAccountUsage;
};

export type AdminAccountDetailDomain = {
  id: string;
  hostname: string;
  status: string;
  graceUntil: string | null;
};

export type AdminAccountDetailSite = {
  id: string;
  name: string;
  subdomain: string | null;
  isOwner: boolean;
  role: Role | null;
  orgId: string;
  orgName: string;
  pageCount: number;
  domains: AdminAccountDetailDomain[];
};

export type AdminAccountDetail = {
  account: {
    sub: string;
    email: string | null;
    hd: string | null;
    createdAt: string;
    lastSeenAt: string;
  };
  orgs: AdminAccountDetailOrg[];
  sites: AdminAccountDetailSite[];
};

type UserDetailRow = {
  sub: string;
  email: string | null;
  hd: string | null;
  created_at: Date;
  last_seen_at: Date;
};

type DetailOrgRow = {
  org_id: string;
  org_name: string;
  org_plan: string;
  role: string;
  seat_count: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  billing_status: string | null;
  billing_plan: string | null;
  billing_interval: string | null;
  billing_seats: number | null;
  current_period_end: Date | null;
  live_pages: number;
  publishes_today: number;
};

type DetailSiteRow = {
  id: string;
  subdomain: string | null;
  owner_sub: string;
  role: string | null;
  org_id: string;
  org_name: string;
  page_count: number;
};

type DetailDomainRow = {
  id: string;
  site_id: string;
  hostname: string;
  status: string;
  grace_until: Date | null;
};

/**
 * Full read-only account view for system admins (#388). Returns null when no
 * row exists in `users`. Never queries secret/token columns or tables.
 */
export async function getAdminAccountDetail(sub: string): Promise<AdminAccountDetail | null> {
  const userRows = await query<UserDetailRow>(
    "SELECT sub, email, hd, created_at, last_seen_at FROM users WHERE sub = $1",
    [sub],
  );
  const user = userRows[0];
  if (!user) return null;

  const pOrgId = personalOrgId(user.sub);

  const [orgRows, siteRows] = await Promise.all([
    query<DetailOrgRow>(
      `SELECT o.id AS org_id,
              o.name AS org_name,
              o.plan AS org_plan,
              m.role,
              (SELECT count(*)::integer FROM org_members om WHERE om.org_id = o.id AND om.role <> 'viewer') AS seat_count,
              b.stripe_customer_id,
              b.stripe_subscription_id,
              b.status AS billing_status,
              b.plan AS billing_plan,
              b.billing_interval,
              b.seats AS billing_seats,
              b.current_period_end,
              (SELECT count(*)::integer FROM site_pages sp WHERE sp.site_id IN (SELECT id FROM sites WHERE org_id = o.id)) AS live_pages,
              (SELECT count(*)::integer FROM publish_reservations pr WHERE pr.org_id = o.id AND pr.at > now() - interval '24 hours') AS publishes_today
         FROM org_members m
         JOIN organizations o ON o.id = m.org_id
         LEFT JOIN org_billing b ON b.org_id = o.id
        WHERE m.sub = $1
        ORDER BY (o.id = $2) DESC, o.created_at ASC, o.id ASC`,
      [user.sub, pOrgId],
    ),
    query<DetailSiteRow>(
      `SELECT s.id,
              s.subdomain,
              s.owner_sub,
              m.role,
              o.id AS org_id,
              o.name AS org_name,
              (SELECT count(*)::integer FROM site_pages sp WHERE sp.site_id = s.id) AS page_count
         FROM sites s
         JOIN organizations o ON o.id = s.org_id
         LEFT JOIN org_members m ON m.org_id = s.org_id AND m.sub = $1
        WHERE s.owner_sub = $1 OR m.sub IS NOT NULL
        ORDER BY (s.owner_sub = $1) DESC, s.created_at ASC, s.id ASC`,
      [user.sub],
    ),
  ]);

  const siteIds = siteRows.map((row) => row.id);
  const domainRows =
    siteIds.length === 0
      ? []
      : await query<DetailDomainRow>(
          `SELECT id, site_id, hostname, status, grace_until
             FROM site_domains
            WHERE site_id = ANY($1::text[])
              AND status <> 'removed'
            ORDER BY created_at ASC, id ASC`,
          [siteIds],
        );

  const domainsBySite = new Map<string, AdminAccountDetailDomain[]>();
  for (const row of domainRows) {
    const domain: AdminAccountDetailDomain = {
      id: row.id,
      hostname: row.hostname,
      status: row.status,
      graceUntil: row.grace_until ? row.grace_until.toISOString() : null,
    };
    const list = domainsBySite.get(row.site_id);
    if (list) list.push(domain);
    else domainsBySite.set(row.site_id, [domain]);
  }

  return {
    account: {
      sub: user.sub,
      email: user.email,
      hd: user.hd,
      createdAt: user.created_at.toISOString(),
      lastSeenAt: user.last_seen_at.toISOString(),
    },
    orgs: orgRows.map((row) => {
      const plan = asPlan(row.org_plan);
      return {
        id: row.org_id,
        name: row.org_name,
        isPersonal: row.org_id === pOrgId,
        role: asRole(row.role),
        plan,
        seatCount: Number(row.seat_count),
        billing: row.stripe_customer_id
          ? {
              stripeCustomerId: row.stripe_customer_id,
              stripeCustomerUrl: stripeCustomerDashboardUrl(row.stripe_customer_id),
              stripeSubscriptionId: row.stripe_subscription_id,
              status: row.billing_status,
              plan: row.billing_plan,
              billingInterval: row.billing_interval,
              seats: row.billing_seats === null ? null : Number(row.billing_seats),
              currentPeriodEnd: row.current_period_end ? row.current_period_end.toISOString() : null,
            }
          : null,
        usage: {
          livePages: Number(row.live_pages),
          maxLivePages: limitFor(plan, "livePages"),
          publishesToday: Number(row.publishes_today),
          maxPublishesPerDay: limitFor(plan, "publishesPerDay"),
        },
      };
    }),
    sites: siteRows.map((row) => ({
      id: row.id,
      name: row.subdomain ?? row.id,
      subdomain: row.subdomain,
      isOwner: row.owner_sub === user.sub,
      role: row.role ? asRole(row.role) : null,
      orgId: row.org_id,
      orgName: row.org_name,
      pageCount: Number(row.page_count),
      domains: domainsBySite.get(row.id) ?? [],
    })),
  };
}
