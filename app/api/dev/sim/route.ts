import { NextResponse } from "next/server";
import { MockDocsError } from "@/lib/dev/mock-docs";
import { parseSimPatch, panelSnapshot } from "@/lib/dev/panel";
import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Arm or clear sticky Google fault knobs for the mock Docs client (#267).
 * Body: `{ httpStatus?, slowMs?, batchFailAfter? }` or `{ clear: true }`.
 */
export async function POST(request: Request) {
  if (!devMockEnabled()) return json({ error: "Not found" }, 404);
  const body: unknown = await request.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body) && (body as { clear?: unknown }).clear === true) {
    devMockDocs().clearSim();
    return json(panelSnapshot());
  }
  const parsed = parseSimPatch(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  try {
    if (Object.keys(parsed.patch).length === 0) return json({ error: "No knobs to update." }, 400);
    devMockDocs().setSim(parsed.patch);
    return json(panelSnapshot());
  } catch (err) {
    if (err instanceof MockDocsError) return json({ error: err.message }, 400);
    throw err;
  }
}
