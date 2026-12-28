import { NextResponse } from "next/server";
import { auditRequest } from "@/lib/audit-request";
import { ServiceError } from "@/lib/service/context";
import { createPage } from "@/lib/service";
import { canAccessSite } from "@/lib/tenant/orgs";
import { readJsonBody, requireSite } from "@/lib/site/request";
import { sitePages } from "@/lib/site/pages";
import { isSampleMode, sessionContext } from "@/lib/store";
import { databaseConfigured } from "@/lib/db/client";
import { devMockMemory } from "@/lib/dev/memory";

export const dynamic = "force-dynamic";

/** The site's pages as a tree with draft, published and changed status (#410, #439). */
export async function GET(request: Request) {
  try {
    // The sandbox and sample mode have no saved site: list their pages unpublished.
    if (await isSampleMode()) return NextResponse.json(await sitePages(await sessionContext(request), "sample"));
    const site = await requireSite(request, "site-pages", "viewer", { explicit: true });
    if (!site.ok) return site.response;
    const canChangeFolder = devMockMemory() || !databaseConfigured()
      ? true
      : await canAccessSite(site.sub, site.siteId, "admin");
    const libraryWhenUnbound = new URL(request.url).searchParams.get("scope") === "editor";
    return NextResponse.json(await sitePages(await sessionContext(request), site.siteId, { canChangeFolder, libraryWhenUnbound }));
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** Creates a page in this site's bound Drive folder when one is set (#439). */
export async function POST(request: Request) {
  try {
    const site = await requireSite(request, "site-pages-create", "editor", { explicit: true });
    if (!site.ok) return site.response;
    const read = await readJsonBody(request);
    if (!read.ok) return read.response;
    const title = (read.body as { title?: unknown } | null)?.title;
    if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
      return NextResponse.json({ error: "title must be text of 1 to 200 characters." }, { status: 400 });
    }
    const ctx = await sessionContext(request);
    ctx.siteId = site.siteId;
    const created = await createPage(ctx, title.trim());
    await auditRequest(request, { event: "page.create", outcome: "ok", fileId: created.page.fileId, resultRevisionId: created.page.revisionId, pagePath: created.page.path, siteId: site.siteId });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
