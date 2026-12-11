import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCeilingJob } from "@/lib/publish/ceiling";
import { r2Configured } from "@/lib/publish/r2";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Applies the per-site request ceiling (runbooks/request-ceiling.md). Called
 * every 10 minutes by the scheduled GitHub workflow with
 * `Authorization: Bearer $CRON_SECRET` (Vercel Hobby cron runs only daily).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Not configured" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!r2Configured() || !process.env.CLOUDFLARE_ANALYTICS_TOKEN?.trim()) return NextResponse.json({ error: "Not configured" }, { status: 503 });
  try {
    return NextResponse.json(await runCeilingJob());
  } catch {
    return NextResponse.json({ error: "Ceiling job failed" }, { status: 502 });
  }
}
