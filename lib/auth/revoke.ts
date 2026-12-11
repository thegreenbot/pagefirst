import { query } from "@/lib/db/client";
import { settleJob } from "@/lib/jobs/store";
import { revokeAllForUser } from "@/lib/oauth/store";

/**
 * "Sign out everywhere" ends every way of acting as the user: API keys, OAuth
 * (MCP) grants and the jobs they queued, not only browser sessions and the
 * Google grant. Without this a key survives the sign-out and works again the
 * next time the user signs in.
 */
export async function revokeAllCredentials(sub: string): Promise<{ keys: number }> {
  const keys = await query<{ id: string }>("UPDATE api_keys SET revoked_at = now() WHERE sub = $1 AND revoked_at IS NULL RETURNING id", [sub]);
  await revokeAllForUser(sub);
  const jobs = await query<{ id: string }>("UPDATE jobs SET cancel_requested = true WHERE sub = $1 AND status IN ('queued', 'running') RETURNING id", [sub]);
  for (const job of jobs) await settleJob(job.id).catch(() => undefined);
  return { keys: keys.length };
}
