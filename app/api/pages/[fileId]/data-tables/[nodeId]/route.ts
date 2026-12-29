import { NextResponse } from "next/server";
import { dataTableError, dataTableSession } from "@/lib/data-tables/http";
import {
  duplicateDataTable,
  readDataTable,
  recreateDataTable,
  refreshDataTable,
  relinkDataTable,
  unlinkDataTable,
  writeDataTable,
} from "@/lib/service/data-tables";
import { isSafeId } from "@/lib/page/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  const { fileId, nodeId } = await context.params;
  const ready = await dataTableSession(request, fileId, "data-table-read", 60);
  if (!ready.ok) return ready.response;
  if (!isSafeId(nodeId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  try {
    return NextResponse.json({ table: await readDataTable(ready.ctx, fileId, nodeId) });
  } catch (error) {
    return dataTableError(error);
  }
}

export async function PUT(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  const { fileId, nodeId } = await context.params;
  const ready = await dataTableSession(request, fileId, "data-table-write", 30);
  if (!ready.ok) return ready.response;
  if (!isSafeId(nodeId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  let body: { headerRow?: boolean; rows?: unknown; baseModifiedTime?: string | null; baseGridHash?: string | null; force?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const result = await writeDataTable(ready.ctx, fileId, nodeId, {
      headerRow: body.headerRow,
      rows: body.rows,
      baseModifiedTime: body.baseModifiedTime,
      baseGridHash: body.baseGridHash,
      force: body.force === true,
    });
    if ("code" in result) return NextResponse.json(result, { status: 409 });
    return NextResponse.json({ table: result });
  } catch (error) {
    return dataTableError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  const { fileId, nodeId } = await context.params;
  const ready = await dataTableSession(request, fileId, "data-table-delete", 20);
  if (!ready.ok) return ready.response;
  if (!isSafeId(nodeId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  let trashSheet = false;
  try {
    const body = (await request.json()) as { trashSheet?: boolean };
    trashSheet = body.trashSheet === true;
  } catch {
    trashSheet = false;
  }
  try {
    await unlinkDataTable(ready.ctx, fileId, nodeId, trashSheet);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return dataTableError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  const { fileId, nodeId } = await context.params;
  const ready = await dataTableSession(request, fileId, "data-table-sync", 30);
  if (!ready.ok) return ready.response;
  if (!isSafeId(nodeId)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  let body: { action?: string; editorDirty?: boolean; editorGridHash?: string | null; newNodeId?: string; sheetFileId?: string; pageTitle?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    if (body.action === "refresh") {
      const result = await refreshDataTable(ready.ctx, fileId, nodeId, { editorDirty: body.editorDirty, editorGridHash: body.editorGridHash });
      if ("code" in result) return NextResponse.json(result, { status: 409 });
      return NextResponse.json({ table: result });
    }
    if (body.action === "duplicate") {
      if (!body.newNodeId || !isSafeId(body.newNodeId)) return NextResponse.json({ error: "newNodeId is invalid" }, { status: 400 });
      return NextResponse.json({ table: await duplicateDataTable(ready.ctx, fileId, nodeId, body.newNodeId) });
    }
    if (body.action === "recreate") {
      return NextResponse.json({ table: await recreateDataTable(ready.ctx, fileId, nodeId, body.pageTitle) });
    }
    if (body.action === "relink") {
      if (!body.sheetFileId || !isSafeId(body.sheetFileId)) return NextResponse.json({ error: "sheetFileId is invalid" }, { status: 400 });
      return NextResponse.json({ table: await relinkDataTable(ready.ctx, fileId, nodeId, body.sheetFileId) });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return dataTableError(error);
  }
}
