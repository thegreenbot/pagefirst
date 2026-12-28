import { query } from "@/lib/db/client";
import { DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_SITE_ID } from "@/lib/dev/identity";
import { devMockMemory } from "@/lib/dev/memory";
import { normalizeHostname } from "@/lib/domains/hostname";
import { HOSTED_MARKETING_ORIGIN, marketingOrigin } from "@/lib/http/hosts";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { pageUrl } from "@/lib/publish/purge";
import { isReservedPublishLabel } from "@/lib/publish/reserved-hosts";
import { publishDomain } from "@/lib/publish/sites";
import { editorHref } from "@/lib/site/ids";
import { DOMAIN_OK, type Role } from "@/lib/tenant/orgs";

const VISIBLE_SITES = `
  SELECT s.id, s.subdomain, s.owner_sub, s.created_at, o.id AS org_id, o.name AS org_name, m.role
    FROM org_members m
    JOIN organizations o ON o.id = m.org_id
    JOIN users u ON u.sub = m.sub
    JOIN sites s ON s.org_id = o.id
   WHERE m.sub = $1 AND ${DOMAIN_OK}`;

type SitePage = { fileId: string; path: string };
type SiteRow = {
  id: string;
  org_id: string;
  org_name: string;
  role: Role;
  subdomain: string | null;
  custom_domain: string | null;
  page_count: number;
  home_path: string | null;
  pages: SitePage[];
  is_default_site: boolean;
};

export type DashboardSite = {
  id: string;
  name: string;
  role: Role;
  pageCount: number;
  pages: SitePage[];
  publishedUrl: string | null;
  settingsPath: string;
};

function mockDashboardSites(): DashboardSite[] {
  return [
    {
      id: MARKETING_SITE_ID,
      name: "pagefirst.io (marketing)",
      role: "owner",
      pageCount: 0,
      pages: [],
      publishedUrl: "https://pagefirst.io/",
      settingsPath: "/sites/site_pagefirst/pages",
    },
    {
      id: DEV_MOCK_SITE_ID,
      name: "Personal site",
      role: "owner",
      pageCount: 0,
      pages: [],
      publishedUrl: null,
      settingsPath: "/edit/default-about?siteId=site_dev_mock&settings=site",
    },
    {
      id: DEV_MOCK_STUDIO_SITE_ID,
      name: "Studio",
      role: "owner",
      pageCount: 0,
      pages: [],
      publishedUrl: null,
      settingsPath: "/edit/default-about?siteId=site_dev_studio&settings=site",
    },
  ];
}

/** Reads registered sites and their published pages under the same membership rule as site access. */
export async function dashboardSites(sub: string): Promise<DashboardSite[]> {
  if (devMockMemory()) return mockDashboardSites();
  const rows = await query<SiteRow>(
    `WITH visible_sites AS (${VISIBLE_SITES})
     SELECT s.id, s.org_id, s.org_name, s.role, s.subdomain, d.hostname AS custom_domain,
            totals.page_count, COALESCE(totals.home_path, recent.newest_path) AS home_path,
            recent.pages, s.id = COALESCE((SELECT id FROM sites WHERE owner_sub = $1 ORDER BY (id = 'site_pagefirst') DESC, created_at, id LIMIT 1), '') AS is_default_site
       FROM visible_sites s
       LEFT JOIN LATERAL (
         SELECT hostname FROM site_domains WHERE site_id = s.id AND status = 'active'
          ORDER BY created_at, id LIMIT 1
       ) d ON true
       CROSS JOIN LATERAL (
         SELECT count(*)::integer AS page_count, max(path) FILTER (WHERE path = 'index') AS home_path
           FROM site_pages WHERE site_id = s.id
       ) totals
       CROSS JOIN LATERAL (
         SELECT COALESCE(json_agg(json_build_object('fileId', file_id, 'path', path) ORDER BY published_at DESC, file_id), '[]') AS pages,
                (array_agg(path ORDER BY published_at DESC, file_id))[1] AS newest_path
           FROM (SELECT file_id, path, published_at FROM site_pages WHERE site_id = s.id ORDER BY published_at DESC, file_id LIMIT 3) p
       ) recent
      ORDER BY (s.id = 'site_pagefirst') DESC, (s.owner_sub = $1) DESC, s.created_at, s.id`,
    [sub],
  );
  const domain = publishDomain();
  return rows.map((row) => {
    const isMarketing = row.id === MARKETING_SITE_ID;
    const mOrigin = isMarketing ? (marketingOrigin() ?? HOSTED_MARKETING_ORIGIN) : null;
    const mHost = mOrigin ? normalizeHostname(new URL(mOrigin).hostname) : null;
    const customDomain = row.custom_domain ? normalizeHostname(row.custom_domain) : null;
    const defaultHost = domain && row.subdomain && !isReservedPublishLabel(row.subdomain)
      ? normalizeHostname(`${row.subdomain}.${domain}`)
      : null;
    const hostname = customDomain?.ok ? customDomain.hostname : defaultHost?.ok ? defaultHost.hostname : null;
    const publishedUrl = isMarketing
      ? mHost?.ok && row.home_path
        ? pageUrl(mHost.hostname, row.home_path)
        : `${mOrigin}/`
      : hostname && row.home_path
        ? pageUrl(hostname, row.home_path)
        : null;
    const settingsPage = row.pages[0];
    const orgSettings = row.role === "admin" || row.role === "owner" ? `/orgs/${encodeURIComponent(row.org_id)}` : "/orgs";
    return {
      id: row.id,
      name: isMarketing
        ? "pagefirst.io (marketing)"
        : row.org_name === "Personal"
          ? "Personal site"
          : row.org_name,
      role: row.role,
      pageCount: row.page_count,
      pages: row.pages,
      publishedUrl,
      settingsPath: row.is_default_site && settingsPage
        ? editorHref(settingsPage.fileId, row.id, { settings: "site" })
        : orgSettings,
    };
  });
}

export type DashboardEdit = {
  fileId: string;
  title: string;
  at: string;
  status: "Draft" | "Published" | "Unpublished changes";
  siteId: string | null;
  siteName: string | null;
};

/** Uses the actor index and a bounded activity window; never fetches Drive metadata. */
export async function dashboardRecentEdits(sub: string): Promise<DashboardEdit[]> {
  if (devMockMemory()) {
    return [
      { fileId: "default-about", title: "About", at: new Date().toISOString(), status: "Draft", siteId: DEV_MOCK_SITE_ID, siteName: "Personal site" },
    ];
  }
  const rows = await query<{
    file_id: string;
    title: string | null;
    at: Date;
    result_revision_id: string | null;
    published: boolean;
    published_revision_id: string | null;
    site_id: string | null;
    site_name: string | null;
  }>(
    `WITH visible_sites AS (${VISIBLE_SITES}), activity AS (
       SELECT id, file_id, at, page_path, site_id, result_revision_id
         FROM audit_events
        WHERE actor_sub = $1 AND outcome = 'ok' AND file_id IS NOT NULL
          AND event IN ('page.create', 'page.commit', 'page.publish')
          AND (site_id IS NULL OR site_id IN (SELECT id FROM visible_sites))
        ORDER BY at DESC, id DESC LIMIT 250
     ), recent AS (
       SELECT DISTINCT ON (file_id) * FROM activity ORDER BY file_id, at DESC, id DESC
     )
     SELECT r.file_id, r.at, r.result_revision_id,
            COALESCE(snapshot.title, NULLIF(r.page_path, ''), live.path) AS title,
            live.path IS NOT NULL AS published, live.revision_id AS published_revision_id,
            COALESCE(r.site_id, live.site_id) AS site_id,
            CASE
              WHEN COALESCE(r.site_id, live.site_id) = 'site_pagefirst' THEN 'pagefirst.io (marketing)'
              WHEN named.org_name = 'Personal' THEN 'Personal site'
              ELSE named.org_name
            END AS site_name
       FROM (SELECT * FROM recent ORDER BY at DESC, id DESC LIMIT 8) r
       LEFT JOIN LATERAL (
         SELECT NULLIF(page #>> '{metadata,title}', '') AS title
           FROM page_snapshots WHERE file_id = r.file_id AND actor_sub = $1
          ORDER BY id DESC LIMIT 1
       ) snapshot ON true
       LEFT JOIN LATERAL (
         SELECT p.path, p.revision_id, p.site_id FROM site_pages p JOIN visible_sites s ON s.id = p.site_id
          WHERE p.file_id = r.file_id AND (r.site_id IS NULL OR p.site_id = r.site_id)
          ORDER BY p.published_at DESC, p.site_id LIMIT 1
       ) live ON true
       LEFT JOIN LATERAL (
         SELECT o.name AS org_name
           FROM sites s
           JOIN organizations o ON o.id = s.org_id
          WHERE s.id = COALESCE(r.site_id, live.site_id)
       ) named ON true
      ORDER BY r.at DESC, r.id DESC`,
    [sub],
  );
  return rows.map((row) => ({
    fileId: row.file_id,
    title: row.title ?? "Untitled page",
    at: row.at.toISOString(),
    status: !row.published
      ? "Draft"
      : row.result_revision_id && row.published_revision_id && row.result_revision_id !== row.published_revision_id
        ? "Unpublished changes"
        : "Published",
    siteId: row.site_id,
    siteName: row.site_name,
  }));
}
