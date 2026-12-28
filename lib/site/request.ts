import { NextResponse } from "next/server";
import { databaseConfigured } from "@/lib/db/client";
import { DEV_MOCK_SITE_ID, DEV_MOCK_SUB } from "@/lib/dev/identity";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { devMockEnabled } from "@/lib/dev/mode";
import { callerKey, checkRateLimit, requireGoogleWriter, tooManyRequests } from "@/lib/guard";
import { readTextCapped } from "@/lib/http/body";
import { canAccessSite, type Role } from "@/lib/tenant/orgs";
import { PlanError } from "@/lib/tenant/plans";
import { ConfigError, siteForOwner } from "./theme-config";

const MAX_BODY = 512 * 1024;

const SITE_ID = /^[\w-]{1,64}$/;

/** Explicit site from `?siteId=` or `X-Pagefirst-Site`. Query wins when both are set. */
export function requestedSiteId(request: Request): string | null {
  const query = new URL(request.url).searchParams.get("siteId")?.trim() ?? "";
  if (query) return query;
  const header = request.headers.get("x-pagefirst-site")?.trim() ?? "";
  return header || null;
}

/** The caller's site, or the response to send instead. Site settings need a signed-in owner and Postgres. */
export async function requireSite(
  request: Request,
  bucket: string,
  minimum: Role = "viewer",
  options: { explicit?: boolean } = {},
): Promise<{ ok: true; siteId: string; sub: string } | { ok: false; response: NextResponse }> {
  const writer = await requireGoogleWriter();
  if (!writer.ok) return { ok: false, response: NextResponse.json({ error: writer.error }, { status: 401 }) };
  // Dev-mock keeps one in-memory site for its user when Postgres is not configured (#263).
  const memory = !databaseConfigured() && devMockEnabled() && writer.sub === DEV_MOCK_SUB;
  if (!writer.sub || (!databaseConfigured() && !memory)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Theme settings are saved per site, which needs a signed-in account." }, { status: 409 }),
    };
  }
  const limit = await checkRateLimit(bucket, callerKey(writer.token, request, writer.sub), 60);
  if (!limit.ok) return { ok: false, response: tooManyRequests("Too many changes. Wait a moment.", limit) };
  // The caller's own site by default; a member of an organization picks one of its sites with X-Pagefirst-Site or ?siteId=.
  const requested = requestedSiteId(request);
  if (options.explicit && !requested) {
    return { ok: false, response: NextResponse.json({ error: "siteId is required" }, { status: 400 }) };
  }
  if (memory) {
    const siteId = await siteForOwner(writer.sub);
    if (!requested) return { ok: true, siteId, sub: writer.sub };
    if (requested !== siteId && requested !== MARKETING_SITE_ID && requested !== DEV_MOCK_SITE_ID) {
      return { ok: false, response: NextResponse.json({ error: "Site not found" }, { status: 404 }) };
    }
    return { ok: true, siteId: requested, sub: writer.sub };
  }
  if (!requested) return { ok: true, siteId: await siteForOwner(writer.sub), sub: writer.sub };
  // A site the caller can't use looks the same as one that doesn't exist.
  if (!SITE_ID.test(requested) || !(await canAccessSite(writer.sub, requested, "viewer"))) {
    return { ok: false, response: NextResponse.json({ error: "Site not found" }, { status: 404 }) };
  }
  if (!(await canAccessSite(writer.sub, requested, minimum))) {
    return { ok: false, response: NextResponse.json({ error: `This needs the ${minimum} role in the site's organization.` }, { status: 403 }) };
  }
  return { ok: true, siteId: requested, sub: writer.sub };
}

export async function readJsonBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const read = await readTextCapped(request, MAX_BODY);
  if (!read.ok) return { ok: false, response: NextResponse.json({ error: "Request is too large" }, { status: 413 }) };
  try {
    return { ok: true, body: JSON.parse(read.text) };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) };
  }
}

export function configErrorResponse(error: unknown): NextResponse {
  if (error instanceof PlanError) return NextResponse.json({ error: error.message, feature: error.feature, upgrade: true }, { status: 402 });
  if (error instanceof ConfigError) return NextResponse.json({ error: error.message, path: error.path }, { status: 400 });
  throw error;
}
