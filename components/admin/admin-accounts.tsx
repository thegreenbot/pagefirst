"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminAccountsResult, AdminAccountSummary } from "@/lib/admin/accounts";
import { planTitle } from "@/lib/tenant/plans";

const PAGE_SIZE = 25;
const buttonClass =
  "border border-rule bg-paper px-3 py-1.5 text-sm text-ink hover:bg-paper-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green disabled:opacity-50";
const inputClass =
  "border border-rule bg-paper px-3 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function planBadgeClass(plan: AdminAccountSummary["plan"]): string {
  if (plan === "enterprise" || plan === "team") return "border border-ink bg-ink px-2 py-0.5 text-xs text-paper";
  if (plan === "pro") return "border border-ink px-2 py-0.5 text-xs text-ink";
  return "border border-rule px-2 py-0.5 text-xs text-ink-soft";
}

function statusLabel(status: string | null): string {
  if (!status) return "—";
  return status.replace(/_/g, " ");
}

export function AdminAccounts() {
  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<AdminAccountsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  const load = useCallback(async (q: string, nextOffset: number) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(nextOffset) });
    if (q) params.set("q", q);
    try {
      const response = await fetch(`/api/admin/accounts?${params.toString()}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as Partial<AdminAccountsResult> & { error?: string };
      if (seq !== requestSeq.current) return;
      if (!response.ok) {
        setError(payload.error ?? "Could not load accounts.");
        setLoading(false);
        return;
      }
      setData({
        accounts: payload.accounts ?? [],
        total: payload.total ?? 0,
        limit: payload.limit ?? PAGE_SIZE,
        offset: payload.offset ?? nextOffset,
      });
    } catch {
      if (seq !== requestSeq.current) return;
      setError("Could not load accounts.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(activeQuery, offset);
  }, [activeQuery, offset, load]);

  function onSearch(event: React.FormEvent) {
    event.preventDefault();
    const next = searchInput.trim();
    if (next === activeQuery && offset === 0) {
      void load(next, 0);
      return;
    }
    setActiveQuery(next);
    setOffset(0);
  }

  function clearSearch() {
    setSearchInput("");
    setActiveQuery("");
    setOffset(0);
  }

  const accounts = data?.accounts ?? [];
  const total = data?.total ?? 0;
  const start = total === 0 ? 0 : offset + 1;
  const end = offset + accounts.length;
  const hasPrev = offset > 0;
  const hasNext = end < total;

  return (
    <main className="pt-8">
      <h1 className="font-serif text-4xl tracking-tight text-ink">Accounts</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Every signed-in account, its organizations and paid seats, effective plan, subscription status, and sites.
      </p>

      <form onSubmit={onSearch} className="mt-6 flex flex-wrap items-end gap-3">
        <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
          Search email or sub
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="alice@example.com or sub"
            className={`${inputClass} mt-1 block w-72 normal-case tracking-normal`}
          />
        </label>
        <button type="submit" disabled={loading} className={buttonClass}>
          Search
        </button>
        {activeQuery ? (
          <button type="button" disabled={loading} onClick={clearSearch} className={buttonClass}>
            Clear
          </button>
        ) : null}
      </form>

      {error ? (
        <p role="status" className="mt-6 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
          {error}
        </p>
      ) : null}

      <div className="mt-6 overflow-x-auto border-y border-rule">
        <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule bg-paper-2 text-xs uppercase tracking-[0.12em] text-ink-soft">
              <th className="px-3 py-2.5 font-normal">Account</th>
              <th className="px-3 py-2.5 font-normal">Personal org</th>
              <th className="px-3 py-2.5 font-normal">Orgs &amp; seats</th>
              <th className="px-3 py-2.5 font-normal">Plan</th>
              <th className="px-3 py-2.5 font-normal">Status</th>
              <th className="px-3 py-2.5 text-right font-normal">Sites</th>
              <th className="px-3 py-2.5 font-normal">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule bg-paper">
            {loading && !data ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-ink-soft">
                  Loading accounts…
                </td>
              </tr>
            ) : accounts.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-ink-soft">
                  {activeQuery ? "No accounts matched that search." : "No accounts yet."}
                </td>
              </tr>
            ) : (
              accounts.map((account) => (
                <tr key={account.sub} className="align-top">
                  <td className="px-3 py-3">
                    <Link
                      href={`/admin/accounts/${encodeURIComponent(account.sub)}`}
                      prefetch={false}
                      className="font-medium text-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green"
                    >
                      {account.email ?? account.sub}
                    </Link>
                    {account.email ? <p className="mt-0.5 text-xs text-ink-soft break-all">{account.sub}</p> : null}
                  </td>
                  <td className="px-3 py-3 text-ink-soft">
                    {account.personalOrg ? (
                      <>
                        <span className="text-ink">{planTitle(account.personalOrg.plan)}</span>
                        <p className="mt-0.5 text-xs">
                          {account.personalOrg.seatCount} {account.personalOrg.seatCount === 1 ? "seat" : "seats"}
                        </p>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-3 text-ink-soft">
                    {account.orgs.length === 0 ? (
                      "—"
                    ) : (
                      <ul className="space-y-1">
                        {account.orgs.map((org) => (
                          <li key={org.id} className="text-xs">
                            <span className="text-ink">{org.name}</span> · {org.seatCount}{" "}
                            {org.seatCount === 1 ? "seat" : "seats"}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <span className={planBadgeClass(account.plan)}>{planTitle(account.plan)}</span>
                  </td>
                  <td className="px-3 py-3 text-ink">
                    <span>{statusLabel(account.subscriptionStatus)}</span>
                    {account.inGracePeriod ? (
                      <span className="mt-1 block w-fit border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink">
                        Grace period
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-ink">{account.siteCount}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-ink-soft">{formatDate(account.createdAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-ink-soft">
        <p>
          {total === 0 ? "0 accounts" : `Showing ${start}–${end} of ${total}`}
          {activeQuery ? ` for “${activeQuery}”` : ""}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading || !hasPrev}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            className={buttonClass}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={loading || !hasNext}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            className={buttonClass}
          >
            Next
          </button>
        </div>
      </div>
    </main>
  );
}
