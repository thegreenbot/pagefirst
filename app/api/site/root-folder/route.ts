import { NextResponse } from "next/server";
import { auditRequest } from "@/lib/audit-request";
import { databaseConfigured } from "@/lib/db/client";
import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { devMockMemory } from "@/lib/dev/memory";
import { pickerOffered } from "@/lib/google/config";
import { requireGoogleWriter } from "@/lib/guard";
import { bindRootFolder } from "@/lib/site/bind-folder";
import { readJsonBody, requireSite } from "@/lib/site/request";
import { readRootFolder, siteDisplayName } from "@/lib/site/root-folder";
import { canAccessSite } from "@/lib/tenant/orgs";

export const dynamic = "force-dynamic";

async function canChange(sub: string, siteId: string): Promise<boolean> {
  if (devMockMemory() || !databaseConfigured()) return true;
  return canAccessSite(sub, siteId, "admin");
}

/** The site's bound Drive root folder, plus mock folders when the Picker is unavailable (#439). */
export async function GET(request: Request) {
  const site = await requireSite(request, "site-root-folder", "viewer", { explicit: true });
  if (!site.ok) return site.response;
  const binding = await readRootFolder(site.siteId);
  return NextResponse.json({
    siteId: site.siteId,
    siteName: await siteDisplayName(site.siteId),
    folderId: binding.folderId,
    folderName: binding.folderName,
    canChangeFolder: await canChange(site.sub, site.siteId),
    picker: pickerOffered() ? "google" : devMockEnabled() ? "mock" : "unavailable",
    ...(devMockEnabled() ? { mockFolders: devMockDocs().listFolders() } : {}),
  });
}

/** Binds a picked Drive folder to the site. Admin or owner only. */
export async function PUT(request: Request) {
  const site = await requireSite(request, "site-root-folder", "admin", { explicit: true });
  if (!site.ok) return site.response;
  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const folderId = (read.body as { folderId?: unknown } | null)?.folderId;
  if (typeof folderId !== "string") return NextResponse.json({ error: "folderId is required" }, { status: 400 });
  const writer = await requireGoogleWriter();
  if (!writer.ok || !writer.token) return NextResponse.json({ error: "Sign in with Google first." }, { status: 401 });
  const bound = await bindRootFolder(writer.token, site.siteId, folderId);
  if (!bound.ok) {
    await auditRequest(request, { event: "site.root_folder", outcome: bound.status === 403 || bound.status === 404 ? "denied" : "error", status: bound.status, siteId: site.siteId });
    return NextResponse.json({ error: bound.error, ...(bound.needsPicker ? { needsPicker: true } : {}) }, { status: bound.status });
  }
  await auditRequest(request, { event: "site.root_folder", outcome: "ok", siteId: site.siteId, status: 200 });
  return NextResponse.json({
    siteId: site.siteId,
    folderId: bound.binding.folderId,
    folderName: bound.binding.folderName,
  });
}
