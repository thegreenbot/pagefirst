import { query, transaction } from "@/lib/db/client";
import { cancelJobsForMemberOnOrg } from "@/lib/jobs/store";
import { seatsChanged } from "@/lib/tenant/member-route";
import { addMember, ensurePersonalOrg, removeMember, ROLES, type Role } from "@/lib/tenant/orgs";
import { adminSiteLabel, detectSiteAnomalies, type AdminSiteDomain, type SiteAnomaly } from "./sites";

const SUB_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export class AdminSiteError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export type AdminSiteMember = {
  sub: string;
  email: string | null;
  role: Role;
  createdAt: string;
};

export type AdminSiteDetail = {
  id: string;
  label: string;
  subdomain: string | null;
  owner: { sub: string; email: string | null; missingUser: boolean } | null;
  org: { id: string; name: string | null; plan: string | null } | null;
  members: AdminSiteMember[];
  customDomains: AdminSiteDomain[];
  pageCount: number;
  lastPublishedAt: string | null;
  blocked: { at: string; reason: string | null; by: string | null } | null;
  anomalies: SiteAnomaly[];
  createdAt: string;
};

type SiteDetailRow = {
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
  page_count: number;
  last_published_at: Date | null;
  custom_domains: AdminSiteDomain[];
};

export async function getAdminSiteDetail(siteId: string): Promise<AdminSiteDetail | null> {
  const [row] = await query<SiteDetailRow>(
    `SELECT s.id, s.subdomain, s.owner_sub, s.org_id, s.created_at,
            s.blocked_at, s.blocked_reason, s.blocked_by,
            u.sub IS NOT NULL AS user_exists, u.email AS user_email,
            o.id IS NOT NULL AS org_exists, o.name AS org_name, o.plan AS org_plan,
            COALESCE(pc.page_count, 0)::integer AS page_count,
            pc.last_published_at,
            COALESCE(cd.domains, '[]'::json) AS custom_domains
       FROM sites s
       LEFT JOIN users u ON u.sub = s.owner_sub
       LEFT JOIN organizations o ON o.id = s.org_id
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
      WHERE s.id = $1`,
    [siteId],
  );
  if (!row) return null;

  const members = row.org_id
    ? (
        await query<{ sub: string; email: string | null; role: Role; created_at: Date }>(
          `SELECT m.sub, u.email, m.role, m.created_at
             FROM org_members m
             LEFT JOIN users u ON u.sub = m.sub
            WHERE m.org_id = $1
            ORDER BY (m.sub = $2) DESC, m.created_at, m.sub`,
          [row.org_id, row.owner_sub ?? ""],
        )
      ).map((m) => ({
        sub: m.sub,
        email: m.email,
        role: m.role,
        createdAt: m.created_at.toISOString(),
      }))
    : [];

  return {
    id: row.id,
    label: adminSiteLabel(row.id, row.subdomain),
    subdomain: row.subdomain,
    owner: row.owner_sub
      ? { sub: row.owner_sub, email: row.user_email, missingUser: !row.user_exists }
      : null,
    org: row.org_id
      ? { id: row.org_id, name: row.org_name, plan: row.org_plan }
      : null,
    members,
    customDomains: row.custom_domains,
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
  };
}

export type AssignSiteOwnerResult = {
  siteId: string;
  created: boolean;
  before: { ownerSub: string | null; orgId: string | null };
  after: { ownerSub: string; orgId: string };
};

export async function assignSiteOwner(input: {
  siteId: string;
  ownerSub: string;
  orgId?: string;
  createIfMissing?: boolean;
}): Promise<AssignSiteOwnerResult> {
  const siteId = input.siteId.trim();
  if (!siteId) throw new AdminSiteError(400, "Site id is required.");
  const ownerSub = input.ownerSub.trim();
  if (!SUB_PATTERN.test(ownerSub)) {
    throw new AdminSiteError(400, "ownerSub must be a valid account id.");
  }
  const requestedOrgId = input.orgId === undefined ? undefined : input.orgId.trim();
  if (requestedOrgId !== undefined && !requestedOrgId) {
    throw new AdminSiteError(400, "orgId must not be empty.");
  }

  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`site:${siteId}`]);
    const existing = await client.query<{ owner_sub: string | null; org_id: string | null }>(
      "SELECT owner_sub, org_id FROM sites WHERE id = $1 FOR UPDATE",
      [siteId],
    );
    const exists = existing.rows.length > 0;
    if (!exists && !input.createIfMissing) {
      throw new AdminSiteError(404, "Site not found.");
    }
    const before = {
      ownerSub: existing.rows[0]?.owner_sub ?? null,
      orgId: existing.rows[0]?.org_id ?? null,
    };

    await client.query("INSERT INTO users (sub) VALUES ($1) ON CONFLICT (sub) DO NOTHING", [ownerSub]);
    let nextOrgId: string;
    if (requestedOrgId) {
      const org = await client.query<{ id: string }>("SELECT id FROM organizations WHERE id = $1", [requestedOrgId]);
      if (!org.rows[0]) throw new AdminSiteError(404, "Organization not found.");
      await client.query(
        `INSERT INTO org_members (org_id, sub, role) VALUES ($1, $2, 'owner')
         ON CONFLICT (org_id, sub) DO UPDATE SET role = 'owner'`,
        [requestedOrgId, ownerSub],
      );
      nextOrgId = requestedOrgId;
    } else {
      nextOrgId = await ensurePersonalOrg(client, ownerSub);
    }

    if (!exists) {
      await client.query(
        "INSERT INTO sites (id, owner_sub, org_id) VALUES ($1, $2, $3)",
        [siteId, ownerSub, nextOrgId],
      );
    } else if (before.ownerSub !== ownerSub || before.orgId !== nextOrgId) {
      await client.query(
        "UPDATE sites SET owner_sub = $2, org_id = $3 WHERE id = $1",
        [siteId, ownerSub, nextOrgId],
      );
    }

    return {
      siteId,
      created: !exists,
      before,
      after: { ownerSub, orgId: nextOrgId },
    };
  });
}

export type UnbindSiteOwnerResult = {
  siteId: string;
  before: { ownerSub: string | null; orgId: string | null };
  after: { ownerSub: null; orgId: null };
};

export async function unbindSiteOwner(siteId: string): Promise<UnbindSiteOwnerResult> {
  const id = siteId.trim();
  if (!id) throw new AdminSiteError(400, "Site id is required.");
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`site:${id}`]);
    const existing = await client.query<{ owner_sub: string | null; org_id: string | null }>(
      "SELECT owner_sub, org_id FROM sites WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) throw new AdminSiteError(404, "Site not found.");
    const before = {
      ownerSub: existing.rows[0].owner_sub,
      orgId: existing.rows[0].org_id,
    };
    await client.query("UPDATE sites SET owner_sub = NULL, org_id = NULL WHERE id = $1", [id]);
    return { siteId: id, before, after: { ownerSub: null, orgId: null } };
  });
}

export type SiteMemberChangeResult = {
  siteId: string;
  orgId: string;
  sub: string;
  beforeRole: Role | null;
  afterRole: Role | null;
};

export async function addSiteMember(input: {
  siteId: string;
  sub: string;
  role: string;
}): Promise<SiteMemberChangeResult> {
  const sub = input.sub.trim();
  if (!SUB_PATTERN.test(sub)) {
    throw new AdminSiteError(400, "sub must be a valid account id.");
  }
  if (!(ROLES as readonly string[]).includes(input.role)) {
    throw new AdminSiteError(400, `role must be one of ${ROLES.join(", ")}.`);
  }
  const role = input.role as Role;
  const [site] = await query<{ id: string; org_id: string | null }>(
    "SELECT id, org_id FROM sites WHERE id = $1",
    [input.siteId],
  );
  if (!site) throw new AdminSiteError(404, "Site not found.");
  if (!site.org_id) {
    throw new AdminSiteError(400, "Bind this site to an owner/organization before adding members.");
  }
  const [user] = await query<{ sub: string }>("SELECT sub FROM users WHERE sub = $1", [sub]);
  if (!user) throw new AdminSiteError(404, "Account not found.");

  const [existing] = await query<{ role: Role }>(
    "SELECT role FROM org_members WHERE org_id = $1 AND sub = $2",
    [site.org_id, sub],
  );
  const beforeRole = existing?.role ?? null;
  await addMember(site.org_id, sub, role);
  try {
    await seatsChanged(site.org_id);
  } catch {
    // Best-effort billing sync; membership change already committed.
  }
  return { siteId: site.id, orgId: site.org_id, sub, beforeRole, afterRole: role };
}

export async function removeSiteMember(input: {
  siteId: string;
  sub: string;
}): Promise<SiteMemberChangeResult> {
  const sub = input.sub.trim();
  if (!SUB_PATTERN.test(sub)) {
    throw new AdminSiteError(400, "sub must be a valid account id.");
  }
  const [site] = await query<{ id: string; owner_sub: string | null; org_id: string | null }>(
    "SELECT id, owner_sub, org_id FROM sites WHERE id = $1",
    [input.siteId],
  );
  if (!site) throw new AdminSiteError(404, "Site not found.");
  if (!site.org_id) {
    throw new AdminSiteError(400, "Bind this site to an owner/organization before managing members.");
  }
  if (site.owner_sub && site.owner_sub === sub) {
    throw new AdminSiteError(409, "Reassign the site owner before removing their access.");
  }
  const [existing] = await query<{ role: Role }>(
    "SELECT role FROM org_members WHERE org_id = $1 AND sub = $2",
    [site.org_id, sub],
  );
  if (!existing) throw new AdminSiteError(404, "Member not found.");

  try {
    await removeMember(site.org_id, sub);
  } catch (error) {
    throw new AdminSiteError(409, error instanceof Error ? error.message : "Could not remove member.");
  }
  await cancelJobsForMemberOnOrg(site.org_id, sub).catch(() => undefined);
  try {
    await seatsChanged(site.org_id);
  } catch {
    // Best-effort billing sync; membership change already committed.
  }
  return { siteId: site.id, orgId: site.org_id, sub, beforeRole: existing.role, afterRole: null };
}
