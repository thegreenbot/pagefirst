import { query } from "@/lib/db/client";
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
