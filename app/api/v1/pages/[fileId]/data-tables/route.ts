import { v1 } from "@/lib/api/v1";
import { isSafeId } from "@/lib/page/types";
import { createDataTable } from "@/lib/service/data-tables";
import { ServiceError } from "@/lib/service/context";
import { PlanError } from "@/lib/tenant/plans";

export const dynamic = "force-dynamic";

export function POST(request: Request, context: { params: Promise<{ fileId: string }> }) {
  return v1(
    request,
    "v1-data-table-create",
    20,
    async (ctx) => {
      const { fileId } = await context.params;
      if (!isSafeId(fileId)) throw new ServiceError("invalid", "Invalid page id.");
      const body = (await request.json()) as { nodeId?: string; caption?: string; pageTitle?: string };
      if (!body.nodeId || !isSafeId(body.nodeId)) throw new ServiceError("invalid", "nodeId is invalid.");
      try {
        return { table: await createDataTable(ctx, fileId, { nodeId: body.nodeId, caption: body.caption, pageTitle: body.pageTitle }) };
      } catch (error) {
        if (error instanceof PlanError) throw new ServiceError("forbidden", error.message);
        throw error;
      }
    },
    { idempotent: true, audit: "page.data_table" },
  );
}
