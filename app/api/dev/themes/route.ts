import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { devMockEnabled } from "@/lib/dev/mode";
import { DEV_TEMPLATE_COOKIE, DEV_THEME_COOKIE, resolveDevTheme, selectDevThemeChoice } from "@/lib/dev/themes";
import type { DevThemeSnapshot } from "@/lib/dev/theme-types";

export const dynamic = "force-dynamic";

const MAX_AGE = 60 * 60 * 24 * 30;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The package is omitted from the poll response unless the client asks for it. */
function payload(snapshot: DevThemeSnapshot, includePackage: boolean) {
  const { theme, ...rest } = snapshot;
  return includePackage ? { ...rest, theme } : rest;
}

export async function GET(request: Request) {
  if (!devMockEnabled()) return json({ error: "Dev-mock is off" }, 404);
  const jar = await cookies();
  const snapshot = resolveDevTheme({
    name: jar.get(DEV_THEME_COOKIE)?.value ?? null,
    template: jar.get(DEV_TEMPLATE_COOKIE)?.value ?? null,
  });
  if (!snapshot) return json({ error: "Dev-mock is off" }, 404);
  const includePackage = new URL(request.url).searchParams.get("package") === "1";
  return json(payload(snapshot, includePackage));
}

export async function POST(request: Request) {
  if (!devMockEnabled()) return json({ error: "Dev-mock is off" }, 404);
  const body: unknown = await request.json().catch(() => null);
  const choice = selectDevThemeChoice(body);
  if (!choice.ok) return json({ error: choice.error }, choice.status);
  const response = json(payload(choice.snapshot, true));
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: MAX_AGE,
    secure: new URL(request.url).protocol === "https:",
  };
  if (choice.snapshot.activeKey) response.cookies.set(DEV_THEME_COOKIE, choice.snapshot.activeKey, options);
  response.cookies.set(DEV_TEMPLATE_COOKIE, choice.snapshot.template, options);
  return response;
}
