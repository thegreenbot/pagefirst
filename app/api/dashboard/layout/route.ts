import { parseDashboardLayout } from "@/lib/dashboard/layout";
import { saveDashboardLayout } from "@/lib/dashboard/preferences";
import { databaseConfigured } from "@/lib/db/client";
import { callerKey, checkRateLimit, tooManyRequests } from "@/lib/guard";
import { readJsonObject } from "@/lib/http/body";
import { getSessionSub } from "@/lib/session";

export async function PUT(request: Request): Promise<Response> {
  const sub = await getSessionSub();
  if (!sub) return Response.json({ error: "Sign in to customize your dashboard." }, { status: 401 });
  if (!databaseConfigured()) return Response.json({ error: "Dashboard preferences need a database." }, { status: 503 });

  const limit = await checkRateLimit("dashboard-layout", callerKey(null, request, sub), 30);
  if (!limit.ok) return tooManyRequests("Too many changes. Try again in a moment.", limit);

  const body = await readJsonObject(request);
  if (body instanceof Response) return body;
  const layout = parseDashboardLayout(body);
  if (!layout) return Response.json({ error: "Invalid dashboard layout." }, { status: 400 });

  const saved = await saveDashboardLayout(sub, layout);
  if (!saved) return Response.json({ error: "Sign in again to customize your dashboard." }, { status: 401 });
  return new Response(null, { status: 204 });
}
