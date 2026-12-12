import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";

export type ProviderIdentity = {
  provider: ProviderId;
  subject: string;
  email: string | null;
  verifiedHostedDomain?: string | null;
};

/** Resolves a verified provider subject to Pagefirst's stable account key. */
export async function resolveProviderIdentity(client: PoolClient, identity: ProviderIdentity): Promise<string> {
  const { provider, subject, email } = identity;
  // Google predates the mapping and keeps its original account key. The namespaced hash
  // gives future providers distinct keys without inferring identity from email.
  const legacyGoogle = provider === GOOGLE_PROVIDER;
  const fallback = legacyGoogle ? subject : `${provider}:${createHash("sha256").update(subject).digest("hex")}`;
  const { rows: existing } = await client.query<{ sub: string }>(
    "SELECT sub FROM user_identities WHERE provider = $1 AND provider_sub = $2",
    [provider, subject],
  );
  const sub = existing[0]?.sub ?? fallback;
  // A provider's email domain cannot satisfy a Google Workspace domain lock.
  const hd = legacyGoogle ? identity.verifiedHostedDomain : null;
  await client.query(
    `INSERT INTO users (sub, email, hd) VALUES ($1, $2, $3)
     ON CONFLICT (sub) DO UPDATE SET email = EXCLUDED.email,
       hd = CASE WHEN $4 THEN EXCLUDED.hd ELSE users.hd END, last_seen_at = now()`,
    [sub, email, hd ?? null, hd !== undefined],
  );
  const { rows: mapping } = await client.query<{ sub: string }>(
    `INSERT INTO user_identities (provider, provider_sub, sub) VALUES ($1, $2, $3)
     ON CONFLICT (provider, provider_sub) DO UPDATE SET provider_sub = EXCLUDED.provider_sub
     RETURNING sub`,
    [provider, subject, sub],
  );
  if (mapping[0]?.sub !== sub) throw new Error("The sign-in identity changed. Retry sign-in.");
  return sub;
}
