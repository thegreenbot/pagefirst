import { query } from "@/lib/db/client";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";

export const MARKETING_SITE_LABEL = "pagefirst.io (marketing)";

export function adminSiteLabel(id: string, subdomain: string | null): string {
  return id === MARKETING_SITE_ID ? MARKETING_SITE_LABEL : (subdomain ?? id);
}

export type SiteAnomaly =
  | "no_owner"
  | "owner_missing_user"
  | "no_org"
  | "owner_never_signed_in";

export type AdminSiteDomain = {
  id: string;
  hostname: string;
  status: string;
  lastError: string | null;
  createdAt: string;
  verifiedAt: string | null;
};

export type AdminSite = {
  id: string;
  label: string;
  subdomain: string | null;
  customDomains: AdminSiteDomain[];
  owner: { sub: string; email: string | null; missingUser: boolean } | null;
  org: { id: string; name: string | null; plan: string | null; memberCount: number } | null;
  pageCount: number;
  lastPublishedAt: string | null;
  blocked: { at: string; reason: string | null; by: string | null } | null;
  anomalies: SiteAnomaly[];
  createdAt: string;
};

export type AdminSiteList = {
  sites: AdminSite[];
  total: number;
  limit: number;
  offset: number;
  marketingSiteUnowned: boolean;
};

export function detectSiteAnomalies(input: {
  ownerSub: string | null;
  userExists: boolean;
  userEmail: string | null;
  orgId: string | null;
  orgExists: boolean;
}): SiteAnomaly[] {
  const anomalies: SiteAnomaly[] = [];
  if (!input.ownerSub) {
    anomalies.push("no_owner");
  } else if (!input.userExists) {
    anomalies.push("owner_missing_user");
  } else if (!input.userEmail) {
    anomalies.push("owner_never_signed_in");
  }
  if (!input.orgId || !input.orgExists) {
    anomalies.push("no_org");
  }
  return anomalies;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function parsePagination(params: {
  limit?: string | null;
  offset?: string | null;
}): { limit: number; offset: number } {
  const rawLimit = params.limit ? Number.parseInt(params.limit, 10) : Number.NaN;
  const rawOffset = params.offset ? Number.parseInt(params.offset, 10) : Number.NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  return { limit, offset };
}

type SiteListRow = {
  id: string;
  subdomain: string | null;
  owner_sub: string | null;
  org_id: string | null;
  created_at: Date;
  blocked_at: Date | null;
  blocked_reason: string | null;
  blocked_by: string | null;
  user_exists: boolean;
  user_email: string | null;
  org_exists: boolean;
  org_name: string | null;
  org_plan: string | null;
  member_count: number;
  page_count: number;
  last_published_at: Date | null;
  custom_domains: AdminSiteDomain[];
};

export async function listAdminSites(params: {
  q?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<AdminSiteList> {
  const trimmed = (params.q ?? "").trim();
  const pattern = `%${escapeLike(trimmed)}%`;
  const limit = Math.min(Math.max(Math.trunc(params.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(params.offset ?? 0), 0);

  const where = `
    WHERE (
      $1 = ''
      OR s.id ILIKE $2 ESCAPE '\\'
      OR COALESCE(s.subdomain, '') ILIKE $2 ESCAPE '\\'
      OR COALESCE(s.owner_sub, '') ILIKE $2 ESCAPE '\\'
      OR COALESCE(u.email, '') ILIKE $2 ESCAPE '\\'
      OR COALESCE(o.name, '') ILIKE $2 ESCAPE '\\'
      OR EXISTS (
        SELECT 1 FROM site_domains d
         WHERE d.site_id = s.id AND d.status <> 'removed' AND d.hostname ILIKE $2 ESCAPE '\\'
      )
    )`;

  const [countRow] = await query<{ total: number }>(
    `SELECT count(*)::integer AS total
       FROM sites s
       LEFT JOIN users u ON u.sub = s.owner_sub
       LEFT JOIN organizations o ON o.id = s.org_id
     ${where}`,
    [trimmed, pattern],
  );

  const rows = await query<SiteListRow>(
    `SELECT s.id, s.subdomain, s.owner_sub, s.org_id, s.created_at,
            s.blocked_at, s.blocked_reason, s.blocked_by,
            u.sub IS NOT NULL AS user_exists, u.email AS user_email,
            o.id IS NOT NULL AS org_exists, o.name AS org_name, o.plan AS org_plan,
            COALESCE(mc.member_count, 0)::integer AS member_count,
            COALESCE(pc.page_count, 0)::integer AS page_count,
            pc.last_published_at,
            COALESCE(cd.domains, '[]'::json) AS custom_domains
       FROM sites s
       LEFT JOIN users u ON u.sub = s.owner_sub
       LEFT JOIN organizations o ON o.id = s.org_id
       LEFT JOIN LATERAL (
         SELECT count(*)::integer AS member_count
           FROM org_members m
          WHERE m.org_id = s.org_id
       ) mc ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::integer AS page_count, max(p.published_at) AS last_published_at
           FROM site_pages p
          WHERE p.site_id = s.id
       ) pc ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(
           json_build_object(
             'id', d.id,
             'hostname', d.hostname,
             'status', d.status,
             'lastError', d.last_error,
             'createdAt', d.created_at,
             'verifiedAt', d.verified_at
           ) ORDER BY d.created_at, d.id
         ) AS domains
           FROM site_domains d
          WHERE d.site_id = s.id AND d.status <> 'removed'
       ) cd ON true
     ${where}
      ORDER BY s.created_at DESC, s.id ASC
      LIMIT $3 OFFSET $4`,
    [trimmed, pattern, limit, offset],
  );

  const sites: AdminSite[] = rows.map((row) => ({
    id: row.id,
    label: adminSiteLabel(row.id, row.subdomain),
    subdomain: row.subdomain,
    customDomains: row.custom_domains,
    owner: row.owner_sub
      ? { sub: row.owner_sub, email: row.user_email, missingUser: !row.user_exists }
      : null,
    org: row.org_id
      ? { id: row.org_id, name: row.org_name, plan: row.org_plan, memberCount: row.member_count }
      : null,
    pageCount: row.page_count,
    lastPublishedAt: row.last_published_at ? row.last_published_at.toISOString() : null,
    blocked: row.blocked_at
      ? { at: row.blocked_at.toISOString(), reason: row.blocked_reason, by: row.blocked_by }
      : null,
    anomalies: detectSiteAnomalies({
      ownerSub: row.owner_sub,
      userExists: row.user_exists,
      userEmail: row.user_email,
      orgId: row.org_id,
      orgExists: row.org_exists,
    }),
    createdAt: row.created_at.toISOString(),
  }));

  const [mktRow] = await query<{ owner_sub: string | null }>(
    "SELECT owner_sub FROM sites WHERE id = $1",
    [MARKETING_SITE_ID],
  );
  return {
    sites,
    total: countRow?.total ?? 0,
    limit,
    offset,
    marketingSiteUnowned: !mktRow?.owner_sub,
  };
}
