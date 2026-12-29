import { v1 } from "@/lib/api/v1";
import { isSafeId } from "@/lib/page/types";
import {
  duplicateDataTable,
  readDataTable,
  recreateDataTable,
  refreshDataTable,
  relinkDataTable,
  unlinkDataTable,
  writeDataTable,
} from "@/lib/service/data-tables";
import { ServiceError } from "@/lib/service/context";
import { PlanError } from "@/lib/tenant/plans";

export const dynamic = "force-dynamic";

function wrap<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((error) => {
    if (error instanceof PlanError) throw new ServiceError("forbidden", error.message);
    throw error;
  });
}

export function GET(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  return v1(request, "v1-data-table-read", 120, async (ctx) => {
    const { fileId, nodeId } = await context.params;
    if (!isSafeId(fileId) || !isSafeId(nodeId)) throw new ServiceError("invalid", "Invalid id.");
    return wrap(async () => ({ table: await readDataTable(ctx, fileId, nodeId) }));
  });
}

export function PUT(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  return v1(
    request,
    "v1-data-table-write",
    30,
    async (ctx) => {
      const { fileId, nodeId } = await context.params;
      if (!isSafeId(fileId) || !isSafeId(nodeId)) throw new ServiceError("invalid", "Invalid id.");
      const body = (await request.json()) as { headerRow?: boolean; rows?: unknown; baseModifiedTime?: string | null; baseGridHash?: string | null; force?: boolean };
      return wrap(async () => {
        const result = await writeDataTable(ctx, fileId, nodeId, { ...body, rows: body.rows ?? [] });
        if ("code" in result) throw new ServiceError("conflict", result.message);
        return { table: result };
      });
    },
    { idempotent: true, audit: "page.data_table" },
  );
}

export function DELETE(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  return v1(request, "v1-data-table-delete", 20, async (ctx) => {
    const { fileId, nodeId } = await context.params;
    if (!isSafeId(fileId) || !isSafeId(nodeId)) throw new ServiceError("invalid", "Invalid id.");
    let trashSheet = false;
    try {
      trashSheet = ((await request.json()) as { trashSheet?: boolean }).trashSheet === true;
    } catch {
      trashSheet = false;
    }
    return wrap(async () => {
      await unlinkDataTable(ctx, fileId, nodeId, trashSheet);
      return { ok: true };
    });
  });
}

export function POST(request: Request, context: { params: Promise<{ fileId: string; nodeId: string }> }) {
  return v1(
    request,
    "v1-data-table-sync",
    30,
    async (ctx) => {
      const { fileId, nodeId } = await context.params;
      if (!isSafeId(fileId) || !isSafeId(nodeId)) throw new ServiceError("invalid", "Invalid id.");
      const body = (await request.json()) as { action?: string; editorDirty?: boolean; editorGridHash?: string | null; newNodeId?: string; sheetFileId?: string; pageTitle?: string };
      return wrap(async () => {
        if (body.action === "refresh") {
          const result = await refreshDataTable(ctx, fileId, nodeId, { editorDirty: body.editorDirty, editorGridHash: body.editorGridHash });
          if ("code" in result) throw new ServiceError("conflict", result.message);
          return { table: result };
        }
        if (body.action === "duplicate") {
          if (!body.newNodeId || !isSafeId(body.newNodeId)) throw new ServiceError("invalid", "newNodeId is invalid.");
          return { table: await duplicateDataTable(ctx, fileId, nodeId, body.newNodeId) };
        }
        if (body.action === "recreate") return { table: await recreateDataTable(ctx, fileId, nodeId, body.pageTitle) };
        if (body.action === "relink") {
          if (!body.sheetFileId || !isSafeId(body.sheetFileId)) throw new ServiceError("invalid", "sheetFileId is invalid.");
          return { table: await relinkDataTable(ctx, fileId, nodeId, body.sheetFileId) };
        }
        throw new ServiceError("invalid", "Unknown action.");
      });
    },
    { idempotent: true, audit: "page.data_table" },
  );
}
