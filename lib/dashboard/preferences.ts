import { query } from "@/lib/db/client";
import { resolveDashboardLayout, type DashboardLayout } from "./layout";

export async function readDashboardLayout(sub: string): Promise<DashboardLayout> {
  const [row] = await query<{ dashboard_layout: unknown }>("SELECT dashboard_layout FROM users WHERE sub = $1", [sub]);
  return resolveDashboardLayout(row?.dashboard_layout);
}

export async function saveDashboardLayout(sub: string, layout: DashboardLayout): Promise<boolean> {
  const rows = await query("UPDATE users SET dashboard_layout = $2 WHERE sub = $1 RETURNING sub", [sub, JSON.stringify(layout)]);
  return rows.length === 1;
}
