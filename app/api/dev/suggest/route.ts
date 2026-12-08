import { NextResponse } from "next/server";
import { MockDocsError } from "@/lib/dev/mock-docs";
import { parseFileId, simulateSuggestions } from "@/lib/dev/panel";
import { devMockEnabled } from "@/lib/dev/mode";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Mark a paragraph as pending suggested edits (#267).
 * Body: `{ fileId: string, paragraph?: number }`.
 */
export async function POST(request: Request) {
  if (!devMockEnabled()) return json({ error: "Not found" }, 404);
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseFileId(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  const paragraph =
    body && typeof body === "object" && !Array.isArray(body) ? (body as { paragraph?: unknown }).paragraph : undefined;
  try {
    return json(simulateSuggestions(parsed.fileId, typeof paragraph === "number" && Number.isInteger(paragraph) ? paragraph : 0));
  } catch (err) {
    if (err instanceof MockDocsError) {
      const status = /\((\d{3})\)/.exec(err.message)?.[1];
      return json({ error: err.message }, status === "404" ? 404 : 400);
    }
    throw err;
  }
}
