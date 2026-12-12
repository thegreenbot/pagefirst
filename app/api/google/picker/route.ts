import { NextResponse } from "next/server";
import { readPickerConfig } from "@/lib/google/config";
import { callerKey, checkRateLimit, requireGoogleWriter, tooManyRequests } from "@/lib/guard";
import { sameOrigin } from "@/lib/http/csrf";

export const dynamic = "force-dynamic";

/**
 * What the browser needs to open the Google Picker (#15): the public API key,
 * the Cloud project number, and the signed-in person's own access token.
 * The Picker runs in the browser and cannot use a server session, so this is
 * the one place a token leaves the server. It is the caller's own token,
 * limited to the scopes they consented to (drive.file in narrow mode), and
 * is only handed to a same-origin request.
 *
 * Malformed keys are refused here (#332). Google otherwise reports them as
 * "The API developer key is invalid" inside a cross-origin iframe the app
 * cannot read. The warning names the problem and never the key or token.
 */
export async function GET(request: Request) {
  const config = readPickerConfig();
  if (!config.ok) {
    if (config.problem !== "missing") {
      console.warn(
        JSON.stringify({ level: "warn", type: "google_picker_config", problem: config.problem, error: config.error }),
      );
    }
    return NextResponse.json({ error: config.error }, { status: 503 });
  }
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403 });
  const writer = await requireGoogleWriter();
  if (!writer.ok || !writer.token) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
  const limit = await checkRateLimit("google.picker", callerKey(writer.token, request, writer.sub), 30);
  if (!limit.ok) return tooManyRequests("Too many requests.", limit);
  return NextResponse.json({ apiKey: config.apiKey, appId: config.appId, accessToken: writer.token }, { headers: { "Cache-Control": "no-store" } });
}
