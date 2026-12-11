import { NextResponse, type NextRequest } from "next/server";
import { revokeAllCredentials } from "@/lib/auth/revoke";
import { disconnectGoogle } from "@/lib/auth/server-sessions";
import { editorEntryUrl } from "@/lib/http/hosts";
import { oauthOrigin } from "@/lib/google/origin";
import { auditRequest } from "@/lib/audit-request";
import { clearSessionCookies, getSessionSub } from "@/lib/session";

/** "Sign out everywhere": revokes the Google grant, every session, and every API key and OAuth grant for this account. */
export async function POST(request: NextRequest) {
  const sub = await getSessionSub();
  if (sub) {
    await disconnectGoogle(sub);
    // Keys and OAuth grants end with the sign-out, so they cannot be revived by signing in again.
    await revokeAllCredentials(sub).catch(() => undefined);
  }
  await clearSessionCookies();
  await auditRequest(request, { event: "auth.token_revoked", outcome: "ok", actorSub: sub, status: 303 });
  return NextResponse.redirect(editorEntryUrl(oauthOrigin(request)), 303);
}
