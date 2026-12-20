import { createHash, randomBytes } from "node:crypto";

export const MICROSOFT_COMMON_AUTHORIZE_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
export const MICROSOFT_COMMON_TOKEN_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/token";

export const ONEDRIVE_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "User.Read",
  "Files.ReadWrite",
] as const;

export type PkcePair = {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
};

export type BuildMicrosoftAuthUrlInput = {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: readonly string[];
};

export type MicrosoftIdTokenClaims = {
  iss: string;
  tid: string;
  oid?: string;
  sub?: string;
  email?: string;
  aud: string;
  exp: number;
  now?: number;
};

export type ValidatedMicrosoftIdentity = {
  subject: string;
  tenantId: string;
  objectId: string | null;
  email: string | null;
  /**
   * Security invariant (#323): DOMAIN_OK fails closed until Entra verified-domain
   * support exists. Never auto-link by email.
   */
  verifiedHostedDomain: null;
};

const TENANT_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export function createPkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

export function buildMicrosoftAuthUrl(input: BuildMicrosoftAuthUrlInput): string {
  const { clientId, redirectUri, state, codeChallenge, scopes = ONEDRIVE_SCOPES } = input;
  const url = new URL(MICROSOFT_COMMON_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export function validateMicrosoftIdTokenClaims(
  claims: MicrosoftIdTokenClaims,
  expectedClientId: string,
): ValidatedMicrosoftIdentity {
  if (!expectedClientId) {
    throw new Error("Expected Microsoft client ID is required.");
  }
  if (typeof claims.tid !== "string" || !TENANT_ID_PATTERN.test(claims.tid)) {
    throw new Error("Microsoft ID token has an invalid tenant ID (tid).");
  }
  const expectedIssuer = `https://login.microsoftonline.com/${claims.tid}/v2.0`;
  if (claims.iss !== expectedIssuer) {
    throw new Error(`Microsoft ID token issuer mismatch: expected ${expectedIssuer}.`);
  }
  if (claims.aud !== expectedClientId) {
    throw new Error("Microsoft ID token audience mismatch.");
  }
  const now = claims.now ?? Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= now) {
    throw new Error("Microsoft ID token is expired.");
  }

  const oid = typeof claims.oid === "string" && claims.oid.length > 0 ? claims.oid : null;
  const sub = typeof claims.sub === "string" && claims.sub.length > 0 ? claims.sub : null;
  if (!oid && !sub) {
    throw new Error("Microsoft ID token is missing both oid and sub.");
  }

  return {
    subject: oid ? `${claims.tid}:${oid}` : sub!,
    tenantId: claims.tid,
    objectId: oid,
    email: typeof claims.email === "string" && claims.email.length > 0 ? claims.email : null,
    verifiedHostedDomain: null,
  };
}
