import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { NextResponse, type NextRequest } from "next/server";
import { createSession, saveProviderGrant } from "@/lib/auth/server-sessions";
import { editorEntryUrl, editorHomePath } from "@/lib/http/hosts";
import { oauthOrigin } from "@/lib/google/origin";
import { exchangeCode } from "@/lib/google/oauth";
import { fetchGoogleIdentity } from "@/lib/google/userinfo";
import { auditRequest } from "@/lib/audit-request";
import { claimPendingMemberships } from "@/lib/tenant/orgs";
import { clearPkce, getPkce, serverSessionsEnabled, setAccessToken, setSessionCookie, takeReturnTo } from "@/lib/session";

export async function GET(request: NextRequest) {
  const origin = oauthOrigin(request);
  const fail = async () => {
    await clearPkce();
    return NextResponse.redirect(editorEntryUrl(origin, "error"));
  };

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const stored = await getPkce();
  if (!code || !state || !stored.verifier || state !== stored.state) return fail();

  try {
    const grant = await exchangeCode({ origin, code, verifier: stored.verifier });
    if (serverSessionsEnabled()) {
      // Tokens stay on the server; the browser only gets an opaque session id.
      const identity = await fetchGoogleIdentity(grant.accessToken);
      if (!identity) return fail();
      const sub = await saveProviderGrant({
        provider: GOOGLE_PROVIDER,
        subject: identity.sub,
        email: identity.email,
        verifiedHostedDomain: identity.hd,
      }, grant);
      if (identity.email) await claimPendingMemberships(sub, identity.email, identity.hd).catch(() => undefined);
      const sessionId = await createSession(sub, request.headers.get("user-agent"), GOOGLE_PROVIDER);
      await setSessionCookie(sessionId);
      await auditRequest(request, { event: "auth.sign_in", outcome: "ok", actorSub: sub, status: 302 });
    } else {
      await setAccessToken(grant.accessToken);
      await auditRequest(request, { event: "auth.sign_in", outcome: "ok", actorSub: null, status: 302 });
    }
    await clearPkce();
    return NextResponse.redirect(new URL((await takeReturnTo()) ?? editorHomePath(new URL(origin).hostname), origin));
  } catch {
    return fail();
  }
}
