/**
 * Ownership of the marketing site (#355). `site_pagefirst` was created by the
 * operator bootstrap (code seeds written straight to R2), so it has no row in
 * `sites` and nobody can open it in the app. Binding gives it an owner: that
 * account's `siteForOwner` then returns `site_pagefirst`, so pages it publishes
 * from the app land under sites/site_pagefirst/ and serve on pagefirst.io through
 * the existing `hosts/` mappings. Further editors join as members of the owner's
 * organization.
 */

import { transaction } from "@/lib/db/client";
import { ensurePersonalOrg } from "@/lib/tenant/orgs";
import { MARKETING_SITE_ID } from "./site";

export type MarketingOwnerResult = { siteId: string; ownerSub: string; created: boolean; previousOwnerSub: string | null };

export async function bindMarketingSite(ownerSub: string): Promise<MarketingOwnerResult> {
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`site:${ownerSub}`]);
    await client.query("INSERT INTO users (sub) VALUES ($1) ON CONFLICT (sub) DO NOTHING", [ownerSub]);
    const orgId = await ensurePersonalOrg(client, ownerSub);
    const existing = await client.query<{ owner_sub: string | null }>("SELECT owner_sub FROM sites WHERE id = $1 FOR UPDATE", [MARKETING_SITE_ID]);
    const exists = existing.rows.length > 0;
    const previous = existing.rows[0]?.owner_sub ?? null;
    if (!exists) {
      await client.query("INSERT INTO sites (id, owner_sub, org_id) VALUES ($1, $2, $3)", [MARKETING_SITE_ID, ownerSub, orgId]);
    } else if (previous !== ownerSub) {
      await client.query("UPDATE sites SET owner_sub = $2, org_id = $3 WHERE id = $1", [MARKETING_SITE_ID, ownerSub, orgId]);
    }
    return { siteId: MARKETING_SITE_ID, ownerSub, created: !exists, previousOwnerSub: previous };
  });
}
