import Link from "next/link";
import type { AdminAccountDetail as AdminAccountDetailData } from "@/lib/admin/accounts";
import { planTitle } from "@/lib/tenant/plans";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatLimit(used: number, max: number | null): string {
  return `${used} / ${max === null ? "Unlimited" : max}`;
}

function statusLabel(status: string | null): string {
  if (!status) return "—";
  return status.replace(/_/g, " ");
}

function planBadgeClass(plan: AdminAccountDetailData["orgs"][number]["plan"]): string {
  if (plan === "enterprise" || plan === "team") return "border border-ink bg-ink px-2 py-0.5 text-xs text-paper";
  if (plan === "pro") return "border border-ink px-2 py-0.5 text-xs text-ink";
  return "border border-rule px-2 py-0.5 text-xs text-ink-soft";
}

export function AdminAccountDetail({ detail }: { detail: AdminAccountDetailData }) {
  const { account, orgs, sites } = detail;

  return (
    <main className="pt-8">
      <nav aria-label="Breadcrumb" className="text-sm text-ink-soft">
        <Link
          href="/admin/accounts"
          prefetch={false}
          className="underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green"
        >
          ← Accounts
        </Link>
      </nav>

      <h1 className="mt-4 font-serif text-4xl tracking-tight text-ink break-words">{account.email ?? account.sub}</h1>
      <p className="mt-2 text-sm text-ink-soft break-all">Read-only account overview.</p>

      <section className="mt-8 border border-rule bg-paper-2 p-5">
        <h2 className="font-serif text-2xl text-ink">Identity</h2>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Email</dt>
            <dd className="mt-1 text-ink break-all">{account.email ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Account sub</dt>
            <dd className="mt-1 font-mono text-xs text-ink break-all">{account.sub}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Workspace domain (hd)</dt>
            <dd className="mt-1 text-ink">{account.hd ?? "None"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Created</dt>
            <dd className="mt-1 text-ink">{formatDateTime(account.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Last seen</dt>
            <dd className="mt-1 text-ink">{formatDateTime(account.lastSeenAt)}</dd>
          </div>
        </dl>
      </section>

      <section className="mt-10">
        <h2 className="font-serif text-2xl text-ink">Organizations &amp; billing</h2>
        {orgs.length === 0 ? (
          <p className="mt-4 border-y border-rule py-4 text-sm text-ink-soft">No organization memberships.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {orgs.map((org) => (
              <li key={org.id} className="border border-rule bg-paper p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-serif text-xl text-ink">{org.name}</h3>
                    {org.isPersonal ? (
                      <span className="border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink-soft">Personal</span>
                    ) : null}
                    <span className={planBadgeClass(org.plan)}>{planTitle(org.plan)}</span>
                    <span className="border border-rule px-2 py-0.5 text-xs text-ink-soft">Role: {org.role}</span>
                  </div>
                  <p className="text-xs text-ink-soft font-mono break-all">{org.id}</p>
                </div>

                <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Paid seats</dt>
                    <dd className="mt-1 text-ink tabular-nums">
                      {org.seatCount} {org.seatCount === 1 ? "seat" : "seats"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Live pages</dt>
                    <dd className="mt-1 text-ink tabular-nums">{formatLimit(org.usage.livePages, org.usage.maxLivePages)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Publishes (24h)</dt>
                    <dd className="mt-1 text-ink tabular-nums">
                      {formatLimit(org.usage.publishesToday, org.usage.maxPublishesPerDay)}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 border-t border-rule pt-4 text-sm">
                  {org.billing ? (
                    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Subscription status</dt>
                        <dd className="mt-1 text-ink">{statusLabel(org.billing.status)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Stripe customer</dt>
                        <dd className="mt-1">
                          <a
                            href={org.billing.stripeCustomerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs text-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green break-all"
                          >
                            {org.billing.stripeCustomerId}
                          </a>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Billed interval / seats</dt>
                        <dd className="mt-1 text-ink">
                          {org.billing.billingInterval ?? "—"} · {org.billing.seats ?? "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs uppercase tracking-[0.14em] text-ink-soft">Current period end</dt>
                        <dd className="mt-1 text-ink">
                          {org.billing.currentPeriodEnd ? formatDate(org.billing.currentPeriodEnd) : "—"}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-ink-soft">No Stripe customer linked to this organization.</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <h2 className="font-serif text-2xl text-ink">Sites &amp; custom domains</h2>
        <div className="mt-4 overflow-x-auto border-y border-rule">
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule bg-paper-2 text-xs uppercase tracking-[0.12em] text-ink-soft">
                <th className="px-3 py-2.5 font-normal">Site</th>
                <th className="px-3 py-2.5 font-normal">Organization</th>
                <th className="px-3 py-2.5 font-normal">Access</th>
                <th className="px-3 py-2.5 text-right font-normal">Pages</th>
                <th className="px-3 py-2.5 font-normal">Custom domains</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule bg-paper">
              {sites.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-ink-soft">
                    No owned or accessible sites.
                  </td>
                </tr>
              ) : (
                sites.map((site) => (
                  <tr key={site.id} className="align-top">
                    <td className="px-3 py-3">
                      <Link
                        href={`/admin/sites/${encodeURIComponent(site.id)}`}
                        prefetch={false}
                        className="font-medium text-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green"
                      >
                        {site.name}
                      </Link>
                      <p className="mt-0.5 font-mono text-xs text-ink-soft break-all">{site.id}</p>
                      {site.subdomain ? <p className="mt-0.5 text-xs text-ink-soft">Subdomain: {site.subdomain}</p> : null}
                    </td>
                    <td className="px-3 py-3 text-ink">{site.orgName}</td>
                    <td className="px-3 py-3 text-ink-soft">
                      {site.isOwner ? <span className="text-ink">Owner</span> : null}
                      {site.isOwner && site.role ? " · " : null}
                      {site.role ?? (!site.isOwner ? "—" : null)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-ink">{site.pageCount}</td>
                    <td className="px-3 py-3 text-ink-soft">
                      {site.domains.length === 0 ? (
                        "—"
                      ) : (
                        <ul className="space-y-1">
                          {site.domains.map((domain) => (
                            <li key={domain.id} className="text-xs">
                              <span className="text-ink">{domain.hostname}</span>{" "}
                              <span className="border border-rule px-1.5 py-0.5 text-ink-soft">{domain.status}</span>
                              {domain.graceUntil ? (
                                <span className="ml-1.5 text-ink-soft">grace until {formatDate(domain.graceUntil)}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
