import { NextResponse } from "next/server";
import { ServiceError } from "@/lib/service/context";
import { requireSite } from "@/lib/site/request";
import { sitePages } from "@/lib/site/pages";
import { sessionContext } from "@/lib/store";

export const dynamic = "force-dynamic";

/** The site's pages as a tree with draft, published and changed status (#410). */
export async function GET(request: Request) {
  const site = await requireSite(request, "site-pages");
  if (!site.ok) return site.response;
  try {
    return NextResponse.json(await sitePages(await sessionContext(request), site.siteId));
  } catch (error) {
    if (error instanceof ServiceError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
