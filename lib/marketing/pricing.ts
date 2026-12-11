/**
 * Public pricing copy (#301). Names and feature gates come from lib/tenant/plans.ts.
 * Prices and numeric publish limits are not decided (#47, #195), so this module
 * does not state either. The contact address is the one already published on /terms.
 */

import { FEATURES, PLANS, featureLabel, planIncludes, planTitle, type Plan } from "@/lib/tenant/plans";

export const HOSTED_CONTACT = "help@pagefirst.io";

const BLURB: Record<Plan, string> = {
  free: "Edit, commit, and publish on the hosted service.",
  pro: "Paid features for one working site.",
  team: "Those paid features, shared in an organization.",
  enterprise: "Provisioning, a domain lock, and theme governance.",
};

export type PricingRow = {
  id: Plan;
  name: string;
  blurb: string;
  /** Always this phrase. There is no public price yet. */
  price: "To be announced";
  features: string[];
};

export function pricingRows(): PricingRow[] {
  return PLANS.map((plan) => ({
    id: plan,
    name: planTitle(plan),
    blurb: BLURB[plan],
    price: "To be announced",
    features: FEATURES.filter((feature) => planIncludes(plan, feature)).map((feature) => featureLabel(feature)),
  }));
}
