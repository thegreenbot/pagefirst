import { NextResponse } from "next/server";
import { requireSystemAdmin } from "@/lib/admin/system";
import { auditRequest } from "@/lib/audit-request";
import { readJsonObject } from "@/lib/http/body";
import { bindMarketingSite } from "@/lib/marketing/owner";

export const dynamic = "force-dynamic";

/**
 * Makes an account the owner of the marketing site (`site_pagefirst`, #355) so
 * its pages open in the editor. POST { sub? }: `sub` defaults to the calling
 * system administrator. System administrators only; audited.
 */
export async function POST(request: Request) {
  const admin = await requireSystemAdmin(request, "admin.marketing-owner");
  if (admin instanceof NextResponse) return admin;
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const sub = body.sub === undefined ? admin.sub : body.sub;
  if (typeof sub !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(sub)) {
    return NextResponse.json({ error: "sub must be a Google account id." }, { status: 400 });
  }
  const result = await bindMarketingSite(sub);
  await auditRequest(request, {
    event: "admin.marketing_owner",
    outcome: "ok",
    siteId: result.siteId,
    pagePath: `owner:${sub}`,
    actorSub: admin.sub,
  });
  return NextResponse.json(result);
}
