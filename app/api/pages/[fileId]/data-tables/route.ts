import { NextResponse } from "next/server";
import { dataTableError, dataTableSession } from "@/lib/data-tables/http";
import { createDataTable } from "@/lib/service/data-tables";
import { isSafeId } from "@/lib/page/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await context.params;
  const ready = await dataTableSession(request, fileId, "data-table-create", 20);
  if (!ready.ok) return ready.response;
  let body: { nodeId?: string; caption?: string; pageTitle?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body.nodeId || !isSafeId(body.nodeId)) return NextResponse.json({ error: "nodeId is invalid" }, { status: 400 });
  try {
    const table = await createDataTable(ready.ctx, fileId, { nodeId: body.nodeId, caption: body.caption, pageTitle: body.pageTitle });
    return NextResponse.json({ table });
  } catch (error) {
    return dataTableError(error);
  }
}
