import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import {
  buildMicrosoftAuthUrl,
  createPkcePair,
  MICROSOFT_COMMON_AUTHORIZE_URL,
  MICROSOFT_COMMON_TOKEN_URL,
  ONEDRIVE_SCOPES,
  validateMicrosoftIdTokenClaims,
} from "./oauth";

const CLIENT_ID = "00000000-1111-2222-3333-444444444444";
const NOW = 1_760_000_000;

describe("lib/onedrive/oauth", () => {
  test("exports Microsoft common endpoints and scopes", () => {
    assert.equal(
      MICROSOFT_COMMON_AUTHORIZE_URL,
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    );
    assert.equal(
      MICROSOFT_COMMON_TOKEN_URL,
      "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    );
    assert.deepEqual(ONEDRIVE_SCOPES, [
      "openid",
      "profile",
      "email",
      "offline_access",
      "User.Read",
      "Files.ReadWrite",
    ]);
  });

  test("createPkcePair produces valid S256 verifier and challenge", () => {
    const pair = createPkcePair();
    assert.equal(pair.codeChallengeMethod, "S256");
    assert.match(pair.codeVerifier, /^[A-Za-z0-9_-]{43,}$/);
    const expected = createHash("sha256").update(pair.codeVerifier).digest("base64url");
    assert.equal(pair.codeChallenge, expected);
  });

  test("buildMicrosoftAuthUrl constructs common authorize URL with PKCE", () => {
    const pair = createPkcePair();
    const url = new URL(
      buildMicrosoftAuthUrl({
        clientId: CLIENT_ID,
        redirectUri: "https://app.example.com/api/auth/microsoft/callback",
        state: "state-123",
        codeChallenge: pair.codeChallenge,
      }),
    );

    assert.equal(`${url.origin}${url.pathname}`, MICROSOFT_COMMON_AUTHORIZE_URL);
    assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("response_mode"), "query");
    assert.equal(url.searchParams.get("redirect_uri"), "https://app.example.com/api/auth/microsoft/callback");
    assert.equal(url.searchParams.get("state"), "state-123");
    assert.equal(url.searchParams.get("code_challenge"), pair.codeChallenge);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("scope"), ONEDRIVE_SCOPES.join(" "));
  });

  test("accepts valid Work/School claims and keeps verifiedHostedDomain null", () => {
    const tid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const oid = "11111111-2222-3333-4444-555555555555";
    const identity = validateMicrosoftIdTokenClaims(
      {
        iss: `https://login.microsoftonline.com/${tid}/v2.0`,
        tid,
        oid,
        sub: "opaque-sub",
        email: "alice@contoso.com",
        aud: CLIENT_ID,
        exp: NOW + 3600,
        now: NOW,
      },
      CLIENT_ID,
    );

    assert.equal(identity.subject, `${tid}:${oid}`);
    assert.equal(identity.tenantId, tid);
    assert.equal(identity.objectId, oid);
    assert.equal(identity.email, "alice@contoso.com");
    assert.equal(identity.verifiedHostedDomain, null);
  });

  test("accepts Personal consumer account claims with sub fallback", () => {
    const tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
    const identity = validateMicrosoftIdTokenClaims(
      {
        iss: `https://login.microsoftonline.com/${tid}/v2.0`,
        tid,
        sub: "consumer-sub-xyz",
        email: "bob@outlook.com",
        aud: CLIENT_ID,
        exp: NOW + 3600,
        now: NOW,
      },
      CLIENT_ID,
    );

    assert.equal(identity.subject, "consumer-sub-xyz");
    assert.equal(identity.tenantId, tid);
    assert.equal(identity.objectId, null);
    assert.equal(identity.verifiedHostedDomain, null);
  });

  test("rejects wrong issuer, wrong audience, expired token, and missing subject", () => {
    const tid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const base = {
      iss: `https://login.microsoftonline.com/${tid}/v2.0`,
      tid,
      oid: "11111111-2222-3333-4444-555555555555",
      aud: CLIENT_ID,
      exp: NOW + 3600,
      now: NOW,
    };

    assert.throws(
      () => validateMicrosoftIdTokenClaims({ ...base, iss: "https://login.microsoftonline.com/common/v2.0" }, CLIENT_ID),
      /issuer mismatch/i,
    );
    assert.throws(
      () => validateMicrosoftIdTokenClaims({ ...base, aud: "wrong-client-id" }, CLIENT_ID),
      /audience mismatch/i,
    );
    assert.throws(
      () => validateMicrosoftIdTokenClaims({ ...base, exp: NOW }, CLIENT_ID),
      /expired/i,
    );
    assert.throws(
      () => validateMicrosoftIdTokenClaims({ ...base, oid: undefined, sub: undefined }, CLIENT_ID),
      /missing both oid and sub/i,
    );
    assert.throws(
      () => validateMicrosoftIdTokenClaims({ ...base, tid: "bad/tid" }, CLIENT_ID),
      /invalid tenant ID/i,
    );
  });
});
