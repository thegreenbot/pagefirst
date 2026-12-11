"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Publisher = { slug: string; repository: string; invitedBy: string; createdAt: string; revokedAt: string | null };
type Submission = {
  id: string;
  name: string;
  version: string;
  description: string;
  status: "pending" | "approved" | "rejected";
  repository: string | null;
  reason: string | null;
  createdAt: string;
  report: { findings: unknown[]; measured: Record<string, unknown>; breaches: unknown[] };
};

const buttonClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50";
const inputClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink";

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const response = await fetch(url, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: response.ok, data: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

export function AdminThemes({ homeHref = "/library" }: { homeHref?: string }) {
  const [publishers, setPublishers] = useState<Publisher[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [slug, setSlug] = useState("");
  const [repository, setRepository] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([call("/api/admin/theme-publishers", "GET"), call(`/api/admin/theme-submissions?status=${status}`, "GET")]);
    if (!p.ok || !s.ok) {
      setMessage(String((p.ok ? s.data.error : p.data.error) ?? "Could not load."));
      return;
    }
    setPublishers(p.data.publishers as Publisher[]);
    setSubmissions(s.data.submissions as Submission[]);
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(run: () => Promise<{ ok: boolean; data: Record<string, unknown> }>, done: string) {
    setBusy(true);
    setMessage("");
    const result = await run();
    setMessage(result.ok ? done : String(result.data.error ?? "That did not work."));
    setBusy(false);
    if (result.ok) await load();
    return result.ok;
  }

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    if (await act(() => call("/api/admin/theme-publishers", "POST", { slug: slug.trim(), repository: repository.trim() }), `Invited @${slug.trim()}.`)) {
      setSlug("");
      setRepository("");
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-5 py-14">
      <Link href={homeHref} className="text-sm text-ink-soft underline underline-offset-2">
        Back to pages
      </Link>
      <h1 className="mt-4 font-serif text-4xl tracking-tight text-ink">Theme publishers</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Outside publishers are invited by you, build in their own GitHub repository, and every version waits here until you approve it.
      </p>
      {message ? (
        <p role="status" className="mt-6 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
          {message}
        </p>
      ) : null}

      <section className="mt-10">
        <h2 className="font-serif text-2xl text-ink">Publishers</h2>
        <form onSubmit={invite} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
            Scope
            <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="acme" required className={`${inputClass} mt-1 block w-40 normal-case tracking-normal`} />
          </label>
          <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
            GitHub repository
            <input value={repository} onChange={(e) => setRepository(e.target.value)} placeholder="acme/themes" required className={`${inputClass} mt-1 block w-64 normal-case tracking-normal`} />
          </label>
          <button type="submit" disabled={busy} className={buttonClass}>
            Invite
          </button>
        </form>
        <ul className="mt-6 divide-y divide-rule border-y border-rule">
          {publishers.length === 0 ? <li className="py-3 text-ink-soft">No publishers yet.</li> : null}
          {publishers.map((p) => (
            <li key={p.slug} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span>
                <span className="font-medium text-ink">@{p.slug}</span> <span className="text-ink-soft">{p.repository}</span>
                {p.revokedAt ? <span className="ml-3 border border-rule px-2 py-0.5 text-xs text-ink-soft">Revoked</span> : null}
              </span>
              {p.revokedAt ? null : (
                <button type="button" disabled={busy} className={buttonClass} onClick={() => act(() => call(`/api/admin/theme-publishers/${encodeURIComponent(p.slug)}`, "DELETE"), `Revoked @${p.slug}.`)}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-serif text-2xl text-ink">Submissions</h2>
          <label className="text-sm text-ink-soft">
            Show{" "}
            <select value={status} onChange={(e) => setStatus(e.target.value as "pending" | "all")} className={inputClass}>
              <option value="pending">Waiting for review</option>
              <option value="all">Everything</option>
            </select>
          </label>
        </div>
        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {submissions.length === 0 ? <li className="py-3 text-ink-soft">Nothing here.</li> : null}
          {submissions.map((s) => (
            <li key={s.id} className="py-4 text-sm">
              <p>
                <span className="font-medium text-ink">
                  {s.name}@{s.version}
                </span>{" "}
                <span className="border border-rule px-2 py-0.5 text-xs text-ink-soft">{s.status}</span>
              </p>
              <p className="mt-1 text-ink-soft">
                {s.description || "No description."} From {s.repository ?? "unknown"}, {new Date(s.createdAt).toLocaleString()}.
              </p>
              <p className="mt-1 text-ink-soft">
                Sandbox: {s.report.findings.length} findings, {s.report.breaches.length} budget breaches, {Object.keys(s.report.measured).length} fixture pages rendered.
              </p>
              {s.reason ? <p className="mt-1 text-ink">Rejected: {s.reason}</p> : null}
              {s.status === "pending" ? (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button type="button" disabled={busy} className={buttonClass} onClick={() => act(() => call(`/api/admin/theme-submissions/${s.id}`, "POST", { decision: "approve" }), `Approved ${s.name}@${s.version}.`)}>
                    Approve
                  </button>
                  <input
                    value={reasons[s.id] ?? ""}
                    onChange={(e) => setReasons({ ...reasons, [s.id]: e.target.value })}
                    placeholder="Reason for rejecting"
                    aria-label={`Reason for rejecting ${s.name}@${s.version}`}
                    className={`${inputClass} w-72`}
                  />
                  <button
                    type="button"
                    disabled={busy || !(reasons[s.id] ?? "").trim()}
                    className={buttonClass}
                    onClick={() => act(() => call(`/api/admin/theme-submissions/${s.id}`, "POST", { decision: "reject", reason: reasons[s.id] }), `Rejected ${s.name}@${s.version}.`)}
                  >
                    Reject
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
