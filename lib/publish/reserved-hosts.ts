/**
 * Customer sites live at `<label>.<PUBLISH_DOMAIN>` (#94). `app` is the editor
 * host (#301) and must never be one of those labels, even if a host record is
 * written. A specific DNS-only record for `app` still has to point at Vercel
 * so the Worker wildcard never receives the traffic; this check is the
 * application-side half of that rule (#184 reserves the publish domain itself
 * from custom domains, which does not by itself stop a site label).
 *
 * Custom domains on other parents (`app.customer.com`) are not affected.
 */

import { hostnameFrom, originFromEnv, type HostEnv } from "../http/hosts";

export const RESERVED_PUBLISH_LABEL = "app";

export function normalizePublishDomain(value: string | undefined): string | null {
  const domain = value?.trim().toLowerCase().replace(/^\*\./, "").replace(/\.$/, "") ?? "";
  return domain || null;
}

/** The single label under `publishDomain`, or null when `hostname` is not exactly one label under it. */
export function publishLabel(hostname: string, publishDomain: string): string | null {
  const host = hostnameFrom(hostname);
  const domain = normalizePublishDomain(publishDomain);
  if (!host || !domain || host === domain) return null;
  const suffix = `.${domain}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  if (!label || label.includes(".")) return null;
  return label;
}

/** Labels that cannot be assigned under the publish domain. `app` is always included. */
export function reservedPublishLabels(env: HostEnv = process.env): string[] {
  const labels = new Set<string>([RESERVED_PUBLISH_LABEL]);
  for (const part of (env.RESERVED_LABELS ?? "").split(",")) {
    const label = part.trim().toLowerCase();
    if (label && !label.includes(".")) labels.add(label);
  }
  const app = originFromEnv(env.APP_URL);
  const domain = normalizePublishDomain(env.PUBLISH_DOMAIN);
  if (app && domain) {
    const label = publishLabel(new URL(app).hostname, domain);
    if (label) labels.add(label);
  }
  return [...labels];
}

export function isReservedPublishLabel(label: string, env: HostEnv = process.env): boolean {
  return reservedPublishLabels(env).includes(label.trim().toLowerCase());
}

/** True when this hostname is a reserved label directly under the publish domain. */
export function isReservedCustomerHost(hostname: string, env: HostEnv = process.env): boolean {
  const domain = normalizePublishDomain(env.PUBLISH_DOMAIN);
  if (!domain) return false;
  const label = publishLabel(hostname, domain);
  return label !== null && isReservedPublishLabel(label, env);
}

export function assertCustomerHostAllowed(hostname: string, env: HostEnv = process.env): void {
  if (isReservedCustomerHost(hostname, env)) {
    throw new Error("That hostname is reserved.");
  }
}

/**
 * Hostnames a customer can never attach as a custom domain (#184): `RESERVED_DOMAINS`,
 * the app host, and every reserved label under the publish domain (`app.pagefirst.io`).
 */
export function reservedCustomHosts(env: HostEnv = process.env): string[] {
  const hosts = new Set<string>();
  for (const part of (env.RESERVED_DOMAINS ?? "").split(",")) {
    const host = hostnameFrom(part);
    if (host) hosts.add(host);
  }
  const app = originFromEnv(env.APP_URL);
  if (app) hosts.add(new URL(app).hostname);
  const domain = normalizePublishDomain(env.PUBLISH_DOMAIN);
  if (domain) {
    for (const label of reservedPublishLabels(env)) hosts.add(`${label}.${domain}`);
  }
  return [...hosts];
}
