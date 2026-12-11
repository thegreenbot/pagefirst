import { notFound } from "next/navigation";

/**
 * Marketing `/pricing` is served by the published marketing tenant (proxy
 * rewrite). This page exists only so the route stays in the App Router tree.
 */
export default function PricingPage() {
  notFound();
}
