"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { AdminSite, AdminSiteList, SiteAnomaly } from "@/lib/admin/sites";

const buttonClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50";
const inputClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink";
const PAGE_SIZE = 50;

const ANOMALY_LABELS: Record<SiteAnomaly, string> = {
  no_owner: "No owner",
  owner_missing_user: "Owner user missing",
  no_org: "No org",
  owner_never_signed_in: "Owner never signed in",
};

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString();
}

export function AdminSites() {
  const [data, setData] = useState<AdminSiteList | null>(null);
  const [queryInput, setQueryInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [blockingId, setBlockingId] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [confirmBindMarketing, setConfirmBindMarketing] = useState(false);
  const [seedMessage, setSeedMessage] = useState("");

  const load = useCallback(async () => {
    setError("");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (activeQuery) params.set("q", activeQuery);
    const response = await fetch(`/api/admin/sites?${params.toString()}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as Partial<AdminSiteList> & { error?: string };
    if (!response.ok) {
      setError(body.error ?? "Could not load sites.");
      return;
    }
    setData(body as AdminSiteList);
  }, [activeQuery, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  function onSearch(event: React.FormEvent) {
    event.preventDefault();
    setOffset(0);
    setActiveQuery(queryInput.trim());
  }

  function clearSearch() {
    setQueryInput("");
    setOffset(0);
    setActiveQuery("");
  }

  async function bindMarketing() {
    setBusy(true);
    setMessage("");
    setError("");
    const response = await fetch("/api/admin/marketing-owner", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not bind pagefirst.io (marketing).");
      return;
    }
    setConfirmBindMarketing(false);
    setMessage("Bound pagefirst.io (marketing) to your account.");
    await load();
  }

  async function seedMarketing() {
    setBusy(true);
    setSeedMessage("");
    setError("");
    const response = await fetch("/api/admin/marketing-seed", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not seed pagefirst.io into Google Docs.");
      return;
    }
    setSeedMessage("Seeded /, /pricing and /docs into Google Docs.");
    await load();
  }

  async function submitBlock(site: AdminSite) {
    const reason = blockReason.trim();
    if (!reason) return;
    setBusy(true);
    setMessage("");
    setError("");
    const response = await fetch("/api/admin/sites/block", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: site.id, reason }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not block site.");
      return;
    }
    setBlockingId(null);
    setBlockReason("");
    setMessage(`Blocked ${site.id}.`);
    await load();
  }

  async function submitUnblock(site: AdminSite) {
    setBusy(true);
    setMessage("");
    setError("");
    const response = await fetch("/api/admin/sites/block", {
      method: "DELETE",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: site.id }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not unblock site.");
      return;
    }
    setUnblockingId(null);
    setMessage(`Unblocked ${site.id}.`);
    await load();
  }

  const sites = data?.sites ?? [];
  const total = data?.total ?? 0;
  const start = total === 0 ? 0 : offset + 1;
  const end = Math.min(offset + sites.length, total);

  return (
    <main className="pt-8">
      <h1 className="font-serif text-4xl tracking-tight text-ink">Sites</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Every site registered in Pagefirst, including sites with missing owners or organizations and sites currently blocked.
      </p>

      {data?.marketingSiteUnowned ? (
        <div role="alert" className="mt-6 border border-ink bg-paper-2 px-4 py-3 text-sm text-ink">
          <p className="font-medium">
            Warning: pagefirst.io (marketing) has no owner and will not appear on any dashboard.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {confirmBindMarketing ? (
              <>
                <button type="button" disabled={busy} onClick={() => void bindMarketing()} className={buttonClass}>
                  Confirm bind
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirmBindMarketing(false)} className={buttonClass}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={() => setConfirmBindMarketing(true)} className={buttonClass}>
                Bind to my account
              </button>
            )}
          </div>
        </div>
      ) : null}

      {data && !data.marketingSiteUnowned ? (
        <div className="mt-6 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
          <p className="font-medium">Seed pagefirst.io into Google Docs</p>
          <p className="mt-1 text-ink-soft">
            Copies `/`, `/pricing` and `/docs` into the marketing site&apos;s bound Drive folder so live edits are not overwritten on deploy. `/privacy` and `/terms` stay on Next.js. The marketing site owner must be signed in, and the site must have a Drive folder.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void seedMarketing()} className={buttonClass}>
              Seed marketing pages
            </button>
            <a href="/sites/site_pagefirst/pages" className="text-sm text-ink underline">
              Open marketing pages
            </a>
          </div>
          {seedMessage ? <p role="status" className="mt-2">{seedMessage}</p> : null}
        </div>
      ) : null}

      {message ? (
        <p role="status" className="mt-6 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-6 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
          {error}
        </p>
      ) : null}

      <form onSubmit={onSearch} className="mt-8 flex flex-wrap items-end gap-3">
        <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
          Search
          <input
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Site id, domain, owner, email, org"
            className={`${inputClass} mt-1 block w-80 normal-case tracking-normal`}
          />
        </label>
        <button type="submit" disabled={busy} className={buttonClass}>
          Search
        </button>
        {activeQuery ? (
          <button type="button" disabled={busy} onClick={clearSearch} className={buttonClass}>
            Clear
          </button>
        ) : null}
      </form>

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3 text-sm text-ink-soft">
          <p>{data ? `Showing ${start}–${end} of ${total}` : "Loading sites…"}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              className={buttonClass}
            >
              Previous
            </button>
            <button
              type="button"
              disabled={busy || offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              className={buttonClass}
            >
              Next
            </button>
          </div>
        </div>

        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {data && sites.length === 0 ? <li className="py-4 text-sm text-ink-soft">No matching sites.</li> : null}
          {sites.map((site) => (
            <li key={site.id} className="py-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/sites/${encodeURIComponent(site.id)}`}
                      prefetch={false}
                      className="font-medium text-ink underline underline-offset-2"
                    >
                      {site.id}
                    </Link>
                    {site.label !== site.id ? <span className="text-ink-soft">{site.label}</span> : null}
                    {site.blocked ? (
                      <span className="border border-ink bg-ink px-2 py-0.5 text-xs text-paper">Blocked</span>
                    ) : null}
                    {site.anomalies.map((anomaly) => (
                      <span key={anomaly} className="border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink">
                        {ANOMALY_LABELS[anomaly]}
                      </span>
                    ))}
                  </div>

                  <dl className="mt-2 grid gap-x-6 gap-y-1 text-ink-soft sm:grid-cols-2">
                    <div>
                      <dt className="inline">Subdomain: </dt>
                      <dd className="inline text-ink">{site.subdomain ?? "None"}</dd>
                    </div>
                    <div>
                      <dt className="inline">Custom domains: </dt>
                      <dd className="inline text-ink">
                        {site.customDomains.length > 0
                          ? site.customDomains
                              .map((d) => (d.status === "active" ? d.hostname : `${d.hostname} (${d.status})`))
                              .join(", ")
                          : "None"}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">Owner: </dt>
                      <dd className="inline">
                        {site.owner ? (
                          <Link
                            href={`/admin/accounts/${encodeURIComponent(site.owner.sub)}`}
                            prefetch={false}
                            className="text-ink underline underline-offset-2"
                          >
                            {site.owner.email ?? site.owner.sub}
                          </Link>
                        ) : (
                          <span className="font-medium text-ink">No owner</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">Organization: </dt>
                      <dd className="inline text-ink">
                        {site.org
                          ? `${site.org.name ?? site.org.id} (${site.org.memberCount} ${site.org.memberCount === 1 ? "member" : "members"})`
                          : "No organization"}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">Published pages: </dt>
                      <dd className="inline text-ink">{site.pageCount}</dd>
                    </div>
                    <div>
                      <dt className="inline">Last publish: </dt>
                      <dd className="inline text-ink">{formatDate(site.lastPublishedAt)}</dd>
                    </div>
                  </dl>

                  {site.blocked ? (
                    <p className="mt-2 text-ink">
                      Blocked {formatDate(site.blocked.at)}
                      {site.blocked.reason ? ` — ${site.blocked.reason}` : ""}
                      {site.blocked.by ? ` (by ${site.blocked.by})` : ""}
                    </p>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {site.blocked ? (
                    unblockingId === site.id ? (
                      <>
                        <button type="button" disabled={busy} onClick={() => void submitUnblock(site)} className={buttonClass}>
                          Confirm unblock
                        </button>
                        <button type="button" disabled={busy} onClick={() => setUnblockingId(null)} className={buttonClass}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => setUnblockingId(site.id)} className={buttonClass}>
                        Unblock
                      </button>
                    )
                  ) : blockingId === site.id ? null : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBlockingId(site.id);
                        setBlockReason("");
                      }}
                      className={buttonClass}
                    >
                      Block
                    </button>
                  )}
                </div>
              </div>

              {blockingId === site.id ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule pt-3">
                  <input
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="Reason for blocking this site"
                    aria-label={`Reason for blocking ${site.id}`}
                    className={`${inputClass} w-80`}
                  />
                  <button
                    type="button"
                    disabled={busy || !blockReason.trim()}
                    onClick={() => void submitBlock(site)}
                    className={buttonClass}
                  >
                    Confirm block
                  </button>
                  <button type="button" disabled={busy} onClick={() => setBlockingId(null)} className={buttonClass}>
                    Cancel
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
