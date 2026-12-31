"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import type { AdminSiteDetail } from "@/lib/admin/site-access";
import type { SiteAnomaly } from "@/lib/admin/sites";

const buttonClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50";
const inputClass = "border border-rule bg-paper px-3 py-1.5 text-sm text-ink";
const ROLE_OPTIONS = ["viewer", "editor", "admin", "owner"] as const;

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

export function AdminSiteDetailView({ initialSite }: { initialSite: AdminSiteDetail }) {
  const [site, setSite] = useState<AdminSiteDetail>(initialSite);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [blockOpen, setBlockOpen] = useState(false);
  const [blockReason, setBlockReason] = useState("");
  const [confirmUnblock, setConfirmUnblock] = useState(false);

  const [ownerSub, setOwnerSub] = useState(initialSite.owner?.sub ?? "");
  const [ownerOrgId, setOwnerOrgId] = useState("");
  const [confirmReassign, setConfirmReassign] = useState(false);
  const [confirmUnbind, setConfirmUnbind] = useState(false);

  const [memberSub, setMemberSub] = useState("");
  const [memberRole, setMemberRole] = useState<(typeof ROLE_OPTIONS)[number]>("editor");
  const [confirmAddMember, setConfirmAddMember] = useState(false);
  const [confirmRemoveSub, setConfirmRemoveSub] = useState<string | null>(null);

  const [attachHostname, setAttachHostname] = useState("");
  const [confirmAttach, setConfirmAttach] = useState(false);
  const [confirmDetachId, setConfirmDetachId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const response = await fetch(`/api/admin/sites/${encodeURIComponent(site.id)}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as Partial<AdminSiteDetail> & { error?: string };
    if (!response.ok) {
      setError(body.error ?? "Could not reload site.");
      return;
    }
    const next = body as AdminSiteDetail;
    setSite(next);
    setOwnerSub(next.owner?.sub ?? "");
  }, [site.id]);

  async function runAction(
    url: string,
    method: string,
    payload: unknown | undefined,
    done: string,
    onSuccess?: () => void,
  ) {
    setBusy(true);
    setMessage("");
    setError("");
    const response = await fetch(url, {
      method,
      cache: "no-store",
      headers: payload === undefined ? undefined : { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "That did not work.");
      return;
    }
    onSuccess?.();
    setMessage(done);
    await reload();
  }

  return (
    <main className="pt-8">
      <Link href="/admin/sites" prefetch={false} className="text-sm text-ink-soft underline underline-offset-2">
        Back to sites
      </Link>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-4xl tracking-tight text-ink">{site.id}</h1>
        {site.label !== site.id ? <span className="text-lg text-ink-soft">{site.label}</span> : null}
        {site.blocked ? (
          <span className="border border-ink bg-ink px-2 py-0.5 text-xs text-paper">Blocked</span>
        ) : null}
        {site.anomalies.map((anomaly) => (
          <span key={anomaly} className="border border-rule bg-paper-2 px-2 py-0.5 text-xs text-ink">
            {ANOMALY_LABELS[anomaly]}
          </span>
        ))}
      </div>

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

      <section className="mt-8 border-t border-rule pt-6">
        <h2 className="font-serif text-2xl text-ink">Details</h2>
        <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm text-ink-soft sm:grid-cols-2">
          <div>
            <dt className="inline">Subdomain: </dt>
            <dd className="inline text-ink">{site.subdomain ?? "None"}</dd>
          </div>
          <div>
            <dt className="inline">Custom domains: </dt>
            <dd className="inline text-ink">
              {site.customDomains.length > 0
                ? site.customDomains.map((d) => (d.status === "active" ? d.hostname : `${d.hostname} (${d.status})`)).join(", ")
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
                  {site.owner.email ? `${site.owner.email} (${site.owner.sub})` : site.owner.sub}
                </Link>
              ) : (
                <span className="font-medium text-ink">No owner</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="inline">Organization: </dt>
            <dd className="inline text-ink">
              {site.org ? `${site.org.name ?? site.org.id} (${site.org.id}, ${site.org.plan ?? "free"})` : "No organization"}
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
          <div>
            <dt className="inline">Created: </dt>
            <dd className="inline text-ink">{formatDate(site.createdAt)}</dd>
          </div>
        </dl>
      </section>

      <section className="mt-10 border-t border-rule pt-6">
        <h2 className="font-serif text-2xl text-ink">Domains</h2>
        <p className="mt-2 max-w-2xl text-sm text-ink-soft">
          System administrators can attach domains directly (including the publish domain apex and <code>www.</code>) without going through the self-service SaaS provider. The oldest active domain becomes canonical; the app host is always refused.
        </p>

        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!attachHostname.trim()) return;
            setConfirmAttach(true);
          }}
        >
          <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
            Hostname
            <input
              value={attachHostname}
              onChange={(e) => {
                setAttachHostname(e.target.value);
                setConfirmAttach(false);
              }}
              placeholder="pagefirst.io"
              className={`${inputClass} mt-1 block w-72 normal-case tracking-normal`}
            />
          </label>
          <button type="submit" disabled={busy || !attachHostname.trim()} className={buttonClass}>
            Attach domain
          </button>
        </form>

        {confirmAttach ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
            <span>
              Attach <strong>{attachHostname.trim()}</strong> directly to <strong>{site.id}</strong>?
            </span>
            <button
              type="button"
              disabled={busy}
              className={buttonClass}
              onClick={() =>
                void runAction(
                  `/api/admin/sites/${encodeURIComponent(site.id)}/domains`,
                  "POST",
                  { hostname: attachHostname.trim() },
                  `Attached ${attachHostname.trim()}.`,
                  () => {
                    setConfirmAttach(false);
                    setAttachHostname("");
                  },
                )
              }
            >
              Confirm attach
            </button>
            <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmAttach(false)}>
              Cancel
            </button>
          </div>
        ) : null}

        <ul className="mt-6 divide-y divide-rule border-y border-rule">
          {site.customDomains.length === 0 ? <li className="py-3 text-sm text-ink-soft">No attached domains.</li> : null}
          {site.customDomains.map((domain) => (
            <li key={domain.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div>
                <span className="font-medium text-ink">{domain.hostname}</span>
                <span className="ml-2 border border-rule px-2 py-0.5 text-xs text-ink-soft">{domain.status}</span>
                {domain.lastError ? <span className="ml-2 text-xs text-ink-soft">{domain.lastError}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {confirmDetachId === domain.id ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      className={buttonClass}
                      onClick={() =>
                        void runAction(
                          `/api/admin/sites/${encodeURIComponent(site.id)}/domains/${encodeURIComponent(domain.id)}`,
                          "DELETE",
                          undefined,
                          `Detached ${domain.hostname}.`,
                          () => setConfirmDetachId(null),
                        )
                      }
                    >
                      Confirm detach
                    </button>
                    <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmDetachId(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className={buttonClass}
                    onClick={() => setConfirmDetachId(domain.id)}
                  >
                    Detach
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10 border-t border-rule pt-6">
        <h2 className="font-serif text-2xl text-ink">Kill switch</h2>
        {site.blocked ? (
          <div className="mt-3 text-sm">
            <p className="text-ink">
              Blocked {formatDate(site.blocked.at)}
              {site.blocked.reason ? ` — ${site.blocked.reason}` : ""}
              {site.blocked.by ? ` (by ${site.blocked.by})` : ""}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {confirmUnblock ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    className={buttonClass}
                    onClick={() =>
                      void runAction(
                        "/api/admin/sites/block",
                        "DELETE",
                        { target: site.id },
                        `Unblocked ${site.id}.`,
                        () => setConfirmUnblock(false),
                      )
                    }
                  >
                    Confirm unblock
                  </button>
                  <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmUnblock(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmUnblock(true)}>
                  Unblock
                </button>
              )}
            </div>
          </div>
        ) : blockOpen ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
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
              className={buttonClass}
              onClick={() =>
                void runAction(
                  "/api/admin/sites/block",
                  "POST",
                  { target: site.id, reason: blockReason.trim() },
                  `Blocked ${site.id}.`,
                  () => {
                    setBlockOpen(false);
                    setBlockReason("");
                  },
                )
              }
            >
              Confirm block
            </button>
            <button type="button" disabled={busy} className={buttonClass} onClick={() => setBlockOpen(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <div className="mt-3">
            <p className="text-sm text-ink-soft">Site is currently serving normally.</p>
            <button
              type="button"
              disabled={busy}
              className={`${buttonClass} mt-3`}
              onClick={() => {
                setBlockOpen(true);
                setBlockReason("");
              }}
            >
              Block
            </button>
          </div>
        )}
      </section>

      <section className="mt-10 border-t border-rule pt-6">
        <h2 className="font-serif text-2xl text-ink">Ownership</h2>
        <p className="mt-2 max-w-2xl text-sm text-ink-soft">
          Reassigning moves only this site to the new owner (and their personal organization unless an organization id is specified). Unbinding clears both owner and organization.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ownerSub.trim()) return;
            setConfirmReassign(true);
            setConfirmUnbind(false);
          }}
          className="mt-4 flex flex-wrap items-end gap-3"
        >
          <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
            New owner sub
            <input
              value={ownerSub}
              onChange={(e) => {
                setOwnerSub(e.target.value);
                setConfirmReassign(false);
              }}
              placeholder="Google account sub"
              required
              className={`${inputClass} mt-1 block w-64 normal-case tracking-normal`}
            />
          </label>
          <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
            Organization id (optional)
            <input
              value={ownerOrgId}
              onChange={(e) => {
                setOwnerOrgId(e.target.value);
                setConfirmReassign(false);
              }}
              placeholder="Defaults to owner's personal org"
              className={`${inputClass} mt-1 block w-64 normal-case tracking-normal`}
            />
          </label>
          <button type="submit" disabled={busy || !ownerSub.trim()} className={buttonClass}>
            Reassign owner
          </button>
        </form>

        {confirmReassign ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
            <span>
              Reassign <strong>{site.id}</strong> to <strong>{ownerSub.trim()}</strong>
              {ownerOrgId.trim() ? (
                <>
                  {" "}
                  in org <strong>{ownerOrgId.trim()}</strong>
                </>
              ) : (
                " (personal org)"
              )}
              ?
            </span>
            <button
              type="button"
              disabled={busy}
              className={buttonClass}
              onClick={() =>
                void runAction(
                  `/api/admin/sites/${encodeURIComponent(site.id)}/owner`,
                  "PATCH",
                  {
                    action: "reassign",
                    ownerSub: ownerSub.trim(),
                    ...(ownerOrgId.trim() ? { orgId: ownerOrgId.trim() } : {}),
                  },
                  `Reassigned ${site.id} to ${ownerSub.trim()}.`,
                  () => {
                    setConfirmReassign(false);
                    setOwnerOrgId("");
                  },
                )
              }
            >
              Confirm reassign
            </button>
            <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmReassign(false)}>
              Cancel
            </button>
          </div>
        ) : null}

        <div className="mt-6">
          {confirmUnbind ? (
            <div className="flex flex-wrap items-center gap-3 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
              <span>
                Unbind <strong>{site.id}</strong>? It will have no owner or organization and will disappear from every dashboard.
              </span>
              <button
                type="button"
                disabled={busy}
                className={buttonClass}
                onClick={() =>
                  void runAction(
                    `/api/admin/sites/${encodeURIComponent(site.id)}/owner`,
                    "PATCH",
                    { action: "unbind", confirm: true },
                    `Unbound ${site.id}.`,
                    () => setConfirmUnbind(false),
                  )
                }
              >
                Confirm unbind
              </button>
              <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmUnbind(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || (!site.owner && !site.org)}
              className={buttonClass}
              onClick={() => {
                setConfirmUnbind(true);
                setConfirmReassign(false);
              }}
            >
              Unbind site
            </button>
          )}
        </div>
      </section>

      <section className="mt-10 border-t border-rule pt-6">
        <h2 className="font-serif text-2xl text-ink">Manage access</h2>
        {site.org ? (
          <>
            <p className="mt-2 text-sm text-ink-soft">
              Members of <strong>{site.org.name ?? site.org.id}</strong> ({site.org.id}) can access this site according to their role.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!memberSub.trim()) return;
                setConfirmAddMember(true);
              }}
              className="mt-4 flex flex-wrap items-end gap-3"
            >
              <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
                Account sub
                <input
                  value={memberSub}
                  onChange={(e) => {
                    setMemberSub(e.target.value);
                    setConfirmAddMember(false);
                  }}
                  placeholder="Existing account sub"
                  required
                  className={`${inputClass} mt-1 block w-64 normal-case tracking-normal`}
                />
              </label>
              <label className="text-xs uppercase tracking-[0.14em] text-ink-soft">
                Role
                <select
                  value={memberRole}
                  onChange={(e) => {
                    setMemberRole(e.target.value as (typeof ROLE_OPTIONS)[number]);
                    setConfirmAddMember(false);
                  }}
                  className={`${inputClass} mt-1 block normal-case tracking-normal`}
                >
                  {ROLE_OPTIONS.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" disabled={busy || !memberSub.trim()} className={buttonClass}>
                Add member
              </button>
            </form>

            {confirmAddMember ? (
              <div className="mt-3 flex flex-wrap items-center gap-3 border border-rule bg-paper-2 px-4 py-3 text-sm text-ink">
                <span>
                  Grant <strong>{memberSub.trim()}</strong> role <strong>{memberRole}</strong> on <strong>{site.org.id}</strong>?
                </span>
                <button
                  type="button"
                  disabled={busy}
                  className={buttonClass}
                  onClick={() =>
                    void runAction(
                      `/api/admin/sites/${encodeURIComponent(site.id)}/members`,
                      "POST",
                      { sub: memberSub.trim(), role: memberRole },
                      `Granted ${memberSub.trim()} ${memberRole} access.`,
                      () => {
                        setConfirmAddMember(false);
                        setMemberSub("");
                      },
                    )
                  }
                >
                  Confirm add
                </button>
                <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmAddMember(false)}>
                  Cancel
                </button>
              </div>
            ) : null}

            <ul className="mt-6 divide-y divide-rule border-y border-rule">
              {site.members.length === 0 ? <li className="py-3 text-sm text-ink-soft">No members.</li> : null}
              {site.members.map((member) => {
                const isSiteOwner = site.owner?.sub === member.sub;
                return (
                  <li key={member.sub} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <Link
                        href={`/admin/accounts/${encodeURIComponent(member.sub)}`}
                        prefetch={false}
                        className="font-medium text-ink underline underline-offset-2"
                      >
                        {member.email ?? member.sub}
                      </Link>
                      {member.email ? <span className="ml-2 text-ink-soft">{member.sub}</span> : null}
                      <span className="ml-2 border border-rule px-2 py-0.5 text-xs text-ink-soft">{member.role}</span>
                      {isSiteOwner ? <span className="ml-2 text-xs text-ink-soft">(site owner)</span> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isSiteOwner ? (
                        <span className="text-xs text-ink-soft">Reassign owner to remove</span>
                      ) : null}
                      {confirmRemoveSub === member.sub ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            className={buttonClass}
                            onClick={() =>
                              void runAction(
                                `/api/admin/sites/${encodeURIComponent(site.id)}/members/${encodeURIComponent(member.sub)}`,
                                "DELETE",
                                undefined,
                                `Removed ${member.sub}.`,
                                () => setConfirmRemoveSub(null),
                              )
                            }
                          >
                            Confirm remove
                          </button>
                          <button type="button" disabled={busy} className={buttonClass} onClick={() => setConfirmRemoveSub(null)}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || isSiteOwner}
                          title={isSiteOwner ? "Reassign the site owner before removing their access." : undefined}
                          className={buttonClass}
                          onClick={() => setConfirmRemoveSub(member.sub)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="mt-2 text-sm text-ink-soft">
            Bind this site to an owner and organization before adding members.
          </p>
        )}
      </section>
    </main>
  );
}
