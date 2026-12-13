import { createHash, randomBytes } from "node:crypto";
import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { query, readOnlyQuery, transaction } from "@/lib/db/client";
import { open, seal } from "@/lib/crypto/secretbox";
import { refreshAccessToken, revokeToken } from "@/lib/google/oauth";
import { resolveProviderIdentity, type ProviderIdentity } from "./provider-identity";

/**
 * Server-side sessions (#16). The browser holds only a random session id; the
 * database holds its hash, and Google tokens sealed with TOKEN_ENCRYPTION_KEY.
 */

export const IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
export const ABSOLUTE_TIMEOUT_MS = 30 * 24 * 60 * 60 * 1000;
/** Refresh this long before Google's expiry, so a token never dies mid-request. */
const EXPIRY_MARGIN_MS = 60_000;
/** Write last_seen_at at most this often per session. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export type Session = { sub: string; provider: ProviderId; createdAt: Date; lastSeenAt: Date };
export type SessionSummary = { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string; current: boolean };

export function hashSessionId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

type Grant = {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number;
  scope: string;
};

type ProviderCredentials = {
  table: string;
  aadPrefix: string;
  label: string;
  refresh: (refreshToken: string) => Promise<Grant>;
  revoke: (token: string) => Promise<unknown>;
};

// Only provider-owned constants can select a SQL identifier. Google keeps the
// same table and encryption AAD as deployments before provider identities.
const credentials: Record<ProviderId, ProviderCredentials> = {
  [GOOGLE_PROVIDER]: {
    table: "google_tokens",
    aadPrefix: "google_tokens",
    label: "Google",
    refresh: refreshAccessToken,
    revoke: revokeToken,
  },
};

const sealContext = (store: ProviderCredentials, sub: string, kind: "refresh" | "access") => `${store.aadPrefix}:${sub}:${kind}`;

/** Stores a verified provider identity and its grant together. */
export async function saveProviderGrant(identity: ProviderIdentity, grant: Grant): Promise<string> {
  const store = credentials[identity.provider];
  return transaction(async (client) => {
    const sub = await resolveProviderIdentity(client, identity);
    const access = seal(grant.accessToken, sealContext(store, sub, "access"));
    const expiresAt = new Date(Date.now() + grant.expiresInSeconds * 1000);
    if (grant.refreshToken) {
      await client.query(
        `INSERT INTO ${store.table} (sub, refresh_token_sealed, access_token_sealed, access_expires_at, scopes)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (sub) DO UPDATE SET
           refresh_token_sealed = EXCLUDED.refresh_token_sealed,
           access_token_sealed = EXCLUDED.access_token_sealed,
           access_expires_at = EXCLUDED.access_expires_at,
           scopes = EXCLUDED.scopes,
           last_used_at = now()`,
        [sub, seal(grant.refreshToken, sealContext(store, sub, "refresh")), access, expiresAt, grant.scope],
      );
    } else {
      const updated = await client.query(
        `UPDATE ${store.table} SET access_token_sealed = $2, access_expires_at = $3, last_used_at = now()
         WHERE sub = $1 RETURNING sub`,
        [sub, access, expiresAt],
      );
      if (updated.rowCount === 0) throw new Error(`${store.label} did not return a refresh token`);
    }
    return sub;
  });
}

/** Convenience for callers that already know the verified Google subject. */
export async function saveGrant(sub: string, email: string | null, grant: Grant, hd?: string | null): Promise<void> {
  await saveProviderGrant({ provider: GOOGLE_PROVIDER, subject: sub, email, verifiedHostedDomain: hd }, grant);
}

export async function createSession(sub: string, userAgent: string | null, provider: ProviderId = GOOGLE_PROVIDER): Promise<string> {
  const id = randomBytes(32).toString("base64url");
  await query("INSERT INTO sessions (id_hash, sub, user_agent, provider) VALUES ($1, $2, $3, $4)", [
    hashSessionId(id),
    sub,
    userAgent?.slice(0, 200) ?? null,
    provider,
  ]);
  return id;
}

/** Resolves a session. Read-only requests do not renew idle time or remove expired rows. */
export async function readSession(id: string, { readOnly = false } = {}): Promise<Session | null> {
  const read = readOnly ? readOnlyQuery : query;
  const idHash = hashSessionId(id);
  const rows = await read<{ sub: string; provider: ProviderId; created_at: Date; last_seen_at: Date }>(
    "SELECT sub, provider, created_at, last_seen_at FROM sessions WHERE id_hash = $1",
    [idHash],
  ).catch((error: unknown) => {
    // A new deployment may receive an old cookie before `sessions` exists.
    if (readOnly && error && typeof error === "object" && "code" in error && error.code === "42P01") return [];
    throw error;
  });
  const row = rows[0];
  if (!row) return null;
  const now = Date.now();
  if (now - row.created_at.getTime() > ABSOLUTE_TIMEOUT_MS || now - row.last_seen_at.getTime() > IDLE_TIMEOUT_MS) {
    if (!readOnly) await deleteSession(id);
    return null;
  }
  if (!readOnly && now - row.last_seen_at.getTime() > TOUCH_INTERVAL_MS) {
    await query("UPDATE sessions SET last_seen_at = now() WHERE id_hash = $1", [idHash]);
  }
  return { sub: row.sub, provider: row.provider, createdAt: row.created_at, lastSeenAt: row.last_seen_at };
}

export async function deleteSession(id: string): Promise<void> {
  await query("DELETE FROM sessions WHERE id_hash = $1", [hashSessionId(id)]);
}

export async function listSessions(sub: string, currentId: string | null): Promise<SessionSummary[]> {
  const currentHash = currentId ? hashSessionId(currentId) : null;
  const rows = await query<{ id_hash: string; user_agent: string | null; created_at: Date; last_seen_at: Date }>(
    "SELECT id_hash, user_agent, created_at, last_seen_at FROM sessions WHERE sub = $1 ORDER BY last_seen_at DESC",
    [sub],
  );
  return rows.map((row) => ({
    // A prefix of the hash identifies the session without revealing anything usable.
    id: row.id_hash.slice(0, 12),
    userAgent: row.user_agent,
    createdAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    current: row.id_hash === currentHash,
  }));
}

/** Revokes a provider grant and ends sessions established through that provider. */
export async function disconnectProvider(sub: string, provider: ProviderId): Promise<void> {
  const store = credentials[provider];
  const rows = await query<{ refresh_token_sealed: string }>(
    `SELECT refresh_token_sealed FROM ${store.table} WHERE sub = $1`,
    [sub],
  );
  if (rows[0]) {
    try {
      await store.revoke(open(rows[0].refresh_token_sealed, sealContext(store, sub, "refresh")));
    } catch {
      // A token sealed with a retired key can't be revoked by us; deleting it still ends our access.
    }
  }
  await transaction(async (client) => {
    await client.query(`DELETE FROM ${store.table} WHERE sub = $1`, [sub]);
    await client.query("DELETE FROM sessions WHERE sub = $1 AND provider = $2", [sub, provider]);
  });
}

export function disconnectGoogle(sub: string): Promise<void> {
  return disconnectProvider(sub, GOOGLE_PROVIDER);
}

/** Ends one session and revokes the grant when the provider has no active sessions left. */
export async function signOut(id: string): Promise<void> {
  const session = await readSession(id);
  await deleteSession(id);
  if (!session) return;
  const remaining = await query("SELECT 1 FROM sessions WHERE sub = $1 AND provider = $2 LIMIT 1", [session.sub, session.provider]);
  if (remaining.length === 0) await disconnectProvider(session.sub, session.provider);
}

const inflight = new Map<string, Promise<string | null>>();

/**
 * A current access token for this Pagefirst account and provider, refreshing it server-side when it is
 * close to expiry. Concurrent callers share one refresh in this process, and a
 * row lock stops two instances refreshing at once. Background jobs use this too.
 */
export function accessTokenFor(sub: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<string | null> {
  const key = `${provider}:${sub}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const work = loadOrRefresh(sub, credentials[provider]).finally(() => inflight.delete(key));
  inflight.set(key, work);
  return work;
}

async function loadOrRefresh(sub: string, store: ProviderCredentials): Promise<string | null> {
  const fresh = (expiresAt: Date | null) => expiresAt !== null && expiresAt.getTime() - EXPIRY_MARGIN_MS > Date.now();

  const cached = await query<{ access_token_sealed: string | null; access_expires_at: Date | null }>(
    `SELECT access_token_sealed, access_expires_at FROM ${store.table} WHERE sub = $1`,
    [sub],
  );
  if (!cached[0]) return null;
  if (cached[0].access_token_sealed && fresh(cached[0].access_expires_at)) {
    void query(`UPDATE ${store.table} SET last_used_at = now() WHERE sub = $1`, [sub]).catch(() => undefined);
    return open(cached[0].access_token_sealed, sealContext(store, sub, "access"));
  }

  return transaction(async (client) => {
    const { rows } = await client.query<{
      refresh_token_sealed: string;
      access_token_sealed: string | null;
      access_expires_at: Date | null;
    }>(`SELECT refresh_token_sealed, access_token_sealed, access_expires_at FROM ${store.table} WHERE sub = $1 FOR UPDATE`, [sub]);
    const row = rows[0];
    if (!row) return null;
    // Another instance may have refreshed while we waited for the lock.
    if (row.access_token_sealed && fresh(row.access_expires_at)) {
      return open(row.access_token_sealed, sealContext(store, sub, "access"));
    }
    let grant: Grant;
    try {
      grant = await store.refresh(open(row.refresh_token_sealed, sealContext(store, sub, "refresh")));
    } catch (error) {
      if (error instanceof Error && (error.message === "400" || error.message === "401")) {
        // The user revoked access upstream: forget the grant so they are asked to sign in again.
        await client.query(`DELETE FROM ${store.table} WHERE sub = $1`, [sub]);
        return null;
      }
      throw error;
    }
    const expiresAt = new Date(Date.now() + grant.expiresInSeconds * 1000);
    await client.query(
      `UPDATE ${store.table} SET access_token_sealed = $2, access_expires_at = $3, last_used_at = now()
         ${grant.refreshToken ? ", refresh_token_sealed = $4" : ""}
       WHERE sub = $1`,
      grant.refreshToken
        ? [sub, seal(grant.accessToken, sealContext(store, sub, "access")), expiresAt, seal(grant.refreshToken, sealContext(store, sub, "refresh"))]
        : [sub, seal(grant.accessToken, sealContext(store, sub, "access")), expiresAt],
    );
    return grant.accessToken;
  });
}
