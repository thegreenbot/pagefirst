/**
 * Local dev-mock mode (#260). With PAGEFIRST_DEV_MOCK=1 the editor runs against a mocked Google
 * Docs backend so UI and theme work needs no Google, database or billing setup.
 *
 * It is never allowed in production: any hosted signal makes the flag an error, not a no-op.
 */

type Env = Readonly<Record<string, string | undefined>>;

const TRUTHY = new Set(["1", "true", "yes", "on"]);

/** True when the flag is set, whether or not it is safe to honour. */
export function devMockRequested(env: Env = process.env): boolean {
  return TRUTHY.has((env.PAGEFIRST_DEV_MOCK ?? "").trim().toLowerCase());
}

/** Why dev-mock must not run here, or null when this looks like a local development environment. */
export function devMockForbiddenReason(env: Env = process.env): string | null {
  if (env.NODE_ENV === "production") return "NODE_ENV is production";
  if (env.VERCEL || env.VERCEL_ENV) return "this is a Vercel deployment";
  if ((env.PAGEFIRST_EDITION ?? "").trim().toLowerCase() === "hosted") return "PAGEFIRST_EDITION is hosted";
  return null;
}

/** Throws when the flag is set somewhere it must not be. Called at boot and by devMockEnabled. */
export function assertDevMockSafe(env: Env = process.env): void {
  if (!devMockRequested(env)) return;
  const reason = devMockForbiddenReason(env);
  if (reason) throw new Error(`PAGEFIRST_DEV_MOCK is set but ${reason}. Dev-mock mode is for local development only; unset it.`);
}

/** Whether the mocked Google backend is in use. Throws if the flag is set in a hosted environment. */
export function devMockEnabled(env: Env = process.env): boolean {
  if (!devMockRequested(env)) return false;
  assertDevMockSafe(env);
  return true;
}
