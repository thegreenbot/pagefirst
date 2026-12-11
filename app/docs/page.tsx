import { notFound } from "next/navigation";

/**
 * Marketing `/docs` is served by the published marketing tenant (proxy
 * rewrite). This page exists only so the route stays in the App Router tree.
 */
export default function DocsPage() {
  notFound();
}
