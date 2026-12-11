import { NextResponse } from "next/server";
import { MockDocsError } from "@/lib/dev/mock-docs";
import { parseFileId, simulateDrift } from "@/lib/dev/panel";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Simulate a collaborator editing the Doc under the user (#267).
 * Bumps the revision so the next commit with a stale baseRevisionId conflicts.
 * Body: `{ fileId: string, text?: string }`.
 */
export async function POST(request: Request) {
  if (!devMockEnabled()) return json({ error: "Not found" }, 404);
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseFileId(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const text = body && typeof body === "object" && !Array.isArray(body) ? (body as { text?: unknown }).text : undefined;
  try {
    return json(simulateDrift(parsed.fileId, typeof text === "string" && text.length > 0 ? text : undefined));
  } catch (err) {
    if (err instanceof MockDocsError) {
      const status = /\((\d{3})\)/.exec(err.message)?.[1];
      return json({ error: err.message }, status === "404" ? 404 : 400);
    }
    throw err;
  }
}
