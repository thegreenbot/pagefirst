/**
 * What the consent screen shows about a client. Clients register themselves
 * (RFC 7591), so a name is only a claim: the screen also shows where the
 * authorization code will be sent, and marks every client that is not on the
 * operator's allow-list as unverified.
 */

/** The host a code is sent to, with the port when it has one. */
export function redirectHost(redirectUri: string): string {
  try {
    return new URL(redirectUri).host;
  } catch {
    return "an unknown address";
  }
}

/** Client ids the operator has reviewed, from PAGEFIRST_VERIFIED_OAUTH_CLIENTS (comma separated). */
export function isVerifiedClient(clientId: string, env: Record<string, string | undefined> = process.env): boolean {
  const list = (env.PAGEFIRST_VERIFIED_OAUTH_CLIENTS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return list.includes(clientId);
}
