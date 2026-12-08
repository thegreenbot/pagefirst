import { NextResponse } from "next/server";
import { DEV_BATCH_LOG_DEFAULT, panelSnapshot } from "@/lib/dev/panel";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

/**
 * The last N `batchUpdate` request bodies the mock accepted (#267).
 * Query: `?limit=20` (capped by the in-memory log).
 */
export async function GET(request: Request) {
  if (!devMockEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const raw = new URL(request.url).searchParams.get("limit");
  const limit = raw != null && raw !== "" ? Number(raw) : DEV_BATCH_LOG_DEFAULT;
  const batches = Number.isFinite(limit) ? limit : DEV_BATCH_LOG_DEFAULT;
  return NextResponse.json(
    { batches: panelSnapshot(batches).batches },
    { headers: { "cache-control": "no-store" } },
  );
}
