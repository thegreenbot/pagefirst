import { randomBytes } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import pg from "pg";
import { pathToFileURL } from "node:url";
import path from "node:path";

// Playwright loads specs as CommonJS, so the ESM helper shared with the HTTP tests needs a real dynamic import.
const loadServerHelpers = new Function("href", "return import(href)") as (href: string) => Promise<{
  startApp: (options: { google?: boolean; env?: Record<string, string> }) => Promise<{ base: string; stop: () => Promise<void> }>;
  cookiesFrom: (res: Response) => Record<string, string>;
}>;
const helpers = () => loadServerHelpers(pathToFileURL(path.join(process.cwd(), "tests/http/server.mjs")).href);

/**
 * Signed-in e2e (#343): the built app on a real Postgres, with fake Google, and a real server session.
 * Needs `npm run build` and TEST_DATABASE_URL (the CI `integration` job has both).
 */
type App = { base: string; stop: () => Promise<void> };

export const test = base.extend<{ signedIn: void }, { app: App }>({
  app: [
    async ({}, use) => {
      const dbUrl = process.env.TEST_DATABASE_URL?.trim();
      if (!dbUrl) throw new Error("TEST_DATABASE_URL must be set for signed-in e2e");
      const client = new pg.Client({ connectionString: dbUrl });
      await client.connect();
      await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      await client.end();
      const { startApp } = await helpers();
      const app = await startApp({
        google: true,
        env: { DATABASE_URL: dbUrl, TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64") },
      });
      await use(app);
      await app.stop();
    },
    { scope: "worker", auto: true },
  ],
  baseURL: async ({ app }, provide) => provide(app.base),
  // Signs in through the fake Google callback and puts the session cookie on this test's browser context.
  signedIn: [
    async ({ app, context }, use) => {
      const { cookiesFrom } = await helpers();
      const start = await fetch(`${app.base}/api/auth/google`, { redirect: "manual" });
      const jar = cookiesFrom(start);
      const login = await fetch(`${app.base}/api/auth/callback?code=good&state=${encodeURIComponent(jar.pf_state)}`, {
        redirect: "manual",
        headers: { cookie: Object.entries(jar).filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`).join("; ") },
      });
      const session = cookiesFrom(login).pf_session;
      if (!session) throw new Error("fake sign-in did not create a session");
      await context.addCookies([{ name: "pf_session", value: session, url: app.base }]);
      await use();
    },
    { auto: true },
  ],
});

export { expect };
