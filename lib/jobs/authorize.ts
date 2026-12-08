import { query } from "@/lib/db/client";
import { canAccessSite } from "@/lib/tenant/orgs";
import type { JobRow } from "./store";

/**
 * A job runs for hours or days after the request that created it, so every
 * batch re-checks who it runs as. The credential and, for an organization
 * site, the owner's role are looked up again each time, so a revoked key, a
 * revoked OAuth grant, a removed member or a downgraded role stops the job
 * at the next batch instead of letting it finish.
 */

export type JobAuthorization = { ok: true } | { ok: false; code: "credential_revoked" | "membership_revoked" };

const UUID = /^[0-9a-f-]{36}$/;

/** The kind and id inside `kind:id:sub`. The sub is whatever follows the second colon. */
export function parseJobCredential(credentialId: string): { kind: string; id: string } | null {
  const [kind, id] = credentialId.split(":");
  return kind && id ? { kind, id } : null;
}

async function credentialStillValid(job: JobRow): Promise<boolean> {
  const credential = parseJobCredential(job.credentialId);
  if (!credential) return false;
  if (credential.kind === "api_key") {
    if (!UUID.test(credential.id)) return false;
    const rows = await query("SELECT 1 FROM api_keys WHERE id = $1 AND sub = $2 AND revoked_at IS NULL AND expires_at > now()", [credential.id, job.sub]);
    return rows.length > 0;
  }
  if (credential.kind === "oauth") {
    // Any live token of this client for this user: access tokens last an hour, refresh tokens 30 days.
    const rows = await query(
      "SELECT 1 FROM oauth_tokens WHERE client_id = $1 AND sub = $2 AND revoked_at IS NULL AND expires_at > now() LIMIT 1",
      [credential.id, job.sub],
    );
    return rows.length > 0;
  }
  return false;
}

export async function authorizeJob(job: JobRow): Promise<JobAuthorization> {
  if (!(await credentialStillValid(job))) return { ok: false, code: "credential_revoked" };
  if (job.siteId && !(await canAccessSite(job.sub, job.siteId, "editor"))) return { ok: false, code: "membership_revoked" };
  return { ok: true };
}
