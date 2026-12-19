/**
 * Ownership of the marketing site (#355). `site_pagefirst` was created by the
 * operator bootstrap (code seeds written straight to R2), so it has no row in
 * `sites` and nobody can open it in the app. Binding gives it an owner: that
 * account's `siteForOwner` then returns `site_pagefirst`, so pages it publishes
 * from the app land under sites/site_pagefirst/ and serve on pagefirst.io through
 * the existing `hosts/` mappings. Further editors join as members of the owner's
 * organization.
 */

import { assignSiteOwner } from "@/lib/admin/site-access";
import { MARKETING_SITE_ID } from "./site";

export type MarketingOwnerResult = { siteId: string; ownerSub: string; created: boolean; previousOwnerSub: string | null };

export async function bindMarketingSite(ownerSub: string): Promise<MarketingOwnerResult> {
  const result = await assignSiteOwner({ siteId: MARKETING_SITE_ID, ownerSub, createIfMissing: true });
  return {
    siteId: result.siteId,
    ownerSub: result.after.ownerSub,
    created: result.created,
    previousOwnerSub: result.before.ownerSub,
  };
}
