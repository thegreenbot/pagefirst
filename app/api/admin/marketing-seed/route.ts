import { NextResponse } from "next/server";
import { auditRequest } from "@/lib/audit-request";
import { databaseConfigured } from "@/lib/db/client";
import { DEV_MOCK_SUB } from "@/lib/dev/identity";
import { devMockMemory } from "@/lib/dev/memory";
import { callerKey, checkRateLimit, requireGoogleWriter, tooManyRequests } from "@/lib/guard";
import { isMarketingOwner, marketingSeedStatus, MarketingSeedError, seedMarketingPages } from "@/lib/marketing/seed";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { ServiceError } from "@/lib/service/context";
import { sessionContext } from "@/lib/store";

export const dynamic = "force-dynamic";

async function ownerGate(request: Request): Promise<{ sub: string; token: string } | NextResponse> {
  const writer = await requireGoogleWriter();
  if (!writer.ok || !writer.sub) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
  if (!writer.token) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
  const memory = devMockMemory() && writer.sub === DEV_MOCK_SUB;
  if (!databaseConfigured() && !memory) return NextResponse.json({ error: "This needs the database." }, { status: 503 });
  if (!(await isMarketingOwner(writer.sub))) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const limit = await checkRateLimit("admin.marketing-seed", callerKey(writer.token, request, writer.sub), 10);
  if (!limit.ok) return tooManyRequests("Too many requests.", limit);
  return { sub: writer.sub, token: writer.token };
}

function seedError(error: unknown): NextResponse {
  if (error instanceof MarketingSeedError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
  throw error;
}

/** Whether the marketing owner can run the one-time Doc seed (#355). */
export async function GET(request: Request) {
  const gate = await ownerGate(request);
  if (gate instanceof NextResponse) return gate;
  return NextResponse.json(await marketingSeedStatus(gate.sub));
}

/**
 * Creates Google Docs for `/`, `/pricing` and `/docs` in `site_pagefirst`'s
 * bound Drive folder, writes the seed content, publishes, and records
 * `site_pages`. Owner only; uses the caller's `drive.file` token.
 */
export async function POST(request: Request) {
  const gate = await ownerGate(request);
  if (gate instanceof NextResponse) {
    if (gate.status === 404 || gate.status === 401) {
      await auditRequest(request, { event: "marketing.seed", outcome: "denied", status: gate.status, siteId: MARKETING_SITE_ID });
    }
    return gate;
  }
  try {
    const ctx = await sessionContext(request);
    ctx.siteId = MARKETING_SITE_ID;
    const result = await seedMarketingPages(ctx);
    await auditRequest(request, {
      event: "marketing.seed",
      outcome: "ok",
      actorSub: gate.sub,
      siteId: MARKETING_SITE_ID,
      status: 200,
      pagePath: [...result.created, ...result.skipped].map((page) => `${page.path}=${page.fileId}`).join(","),
      fileId: result.created[0]?.fileId ?? result.skipped[0]?.fileId ?? null,
    });
    return NextResponse.json(result);
  } catch (error) {
    const response = seedError(error);
    await auditRequest(request, {
      event: "marketing.seed",
      outcome: response.status === 409 || response.status === 404 ? "denied" : "error",
      actorSub: gate.sub,
      siteId: MARKETING_SITE_ID,
      status: response.status,
    });
    return response;
  }
}
