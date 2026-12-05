import { NextResponse } from "next/server";
import { DEV_BATCH_LOG_DEFAULT, panelSnapshot } from "@/lib/dev/panel";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

/**
 * Snapshot of mock Docs, armed faults and recent batchUpdate bodies (#267).
 * Absent unless PAGEFIRST_DEV_MOCK is on.
 */
export async function GET(request: Request) {
  if (!devMockEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const raw = new URL(request.url).searchParams.get("batches");
  const limit = raw != null && raw !== "" ? Number(raw) : DEV_BATCH_LOG_DEFAULT;
  const batches = Number.isFinite(limit) ? limit : DEV_BATCH_LOG_DEFAULT;
  return NextResponse.json(panelSnapshot(batches), { headers: { "cache-control": "no-store" } });
}
