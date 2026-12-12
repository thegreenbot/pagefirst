import { NextResponse } from "next/server";
import { readPickerConfig } from "@/lib/google/config";
import { callerKey, checkRateLimit, requireGoogleWriter, tooManyRequests } from "@/lib/guard";
import { sameOrigin } from "@/lib/http/csrf";
import { redact } from "@/lib/log";

export const dynamic = "force-dynamic";

/**
 * What the browser needs to open the Google Picker (#15): the public API key,
 * the Cloud project number, and the signed-in person's own access token.
 * The Picker runs in the browser and cannot use a server session, so this is
 * the one place a token leaves the server. It is the caller's own token,
 * limited to the scopes they consented to (drive.file in narrow mode), and
 * is only handed to a same-origin request.
 *
 * Misconfigured values are refused here. The warning and the error name the
 * fix and never include GOOGLE_PICKER_API_KEY or the access token, so the
 * browser does not open Google's iframe just to show an invalid-key error.
 */
export async function GET(request: Request) {
  const picker = readPickerConfig();
  if (picker.state === "off") return NextResponse.json({ error: "The Google Picker is not configured." }, { status: 503 });
  if (picker.state === "invalid") {
    // The message is fixed text. redact() is only for the log line, so a bad value cannot appear there.
    console.warn(redact(JSON.stringify({ level: "warn", type: "google_picker_config", detail: picker.message })));
    return NextResponse.json({ error: picker.message }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403 });
  const writer = await requireGoogleWriter();
  if (!writer.ok || !writer.token) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
  const limit = await checkRateLimit("google.picker", callerKey(writer.token, request, writer.sub), 30);
  if (!limit.ok) return tooManyRequests("Too many requests.", limit);
  return NextResponse.json(
    { apiKey: picker.apiKey, appId: picker.appId, accessToken: writer.token },
    { headers: { "Cache-Control": "no-store" } },
  );
}
