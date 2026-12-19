import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { cookieHeader, cookiesFrom, startApp } from "./server.mjs";

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || null;
if (!dbUrl && process.env.CI) throw new Error("TEST_DATABASE_URL must be set in CI");

async function sql(text, values = []) {
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}

async function signIn(base) {
  const start = await fetch(`${base}/api/auth/google`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const res = await fetch(`${base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
    redirect: "manual",
    headers: { cookie: cookieHeader(cookiesFrom(start)) },
  });
  assert.equal(new URL(res.headers.get("location")).search, "", "sign-in succeeded");
  const session = cookiesFrom(res).pf_session;
  assert.ok(session, "session cookie set");
  return `pf_session=${session}`;
}

describe("admin shell gate (#386)", () => {
  describe("signed-out caller", () => {
    let app;

    before(async () => {
      app = await startApp({ google: true, env: { PAGEFIRST_SYSTEM_ADMINS: "admin-sub-1" } });
    });

    after(async () => {
      await app?.stop();
    });

    test("returns 404 on /admin and /admin/themes", async () => {
      for (const path of ["/admin", "/admin/themes"]) {
        const response = await fetch(`${app.base}${path}`, { redirect: "manual" });
        assert.equal(response.status, 404, `${path} should return 404`);
      }
    });
  });

  describe("signed-in callers", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
    const tokenKey = randomBytes(32).toString("base64");

    before(async () => {
      await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    });

    describe("non-admin", () => {
      let app;
      let cookie;

      before(async () => {
        app = await startApp({
          google: true,
          env: {
            DATABASE_URL: dbUrl,
            TOKEN_ENCRYPTION_KEY: tokenKey,
            PAGEFIRST_SYSTEM_ADMINS: "other-admin-sub",
          },
        });
        cookie = await signIn(app.base);
      });

      after(async () => {
        await app?.stop();
      });

      test("returns 404 on /admin and /admin/themes and hides System admin from /library", async () => {
        for (const path of ["/admin", "/admin/themes"]) {
          const response = await fetch(`${app.base}${path}`, {
            redirect: "manual",
            headers: { cookie },
          });
          assert.equal(response.status, 404, `${path} should return 404 for non-admins`);
        }

        const library = await fetch(`${app.base}/library`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(library.status, 200);
        const html = await library.text();
        assert.doesNotMatch(html, /System admin/);
      });
    });

    describe("system admin", () => {
      let app;
      let cookie;

      before(async () => {
        app = await startApp({
          google: true,
          env: {
            DATABASE_URL: dbUrl,
            TOKEN_ENCRYPTION_KEY: tokenKey,
            PAGEFIRST_SYSTEM_ADMINS: "fake-sub",
          },
        });
        cookie = await signIn(app.base);
      });

      after(async () => {
        await app?.stop();
      });

      test("redirects /admin to /admin/themes, renders shell nav on /admin/themes, and links System admin from /library", async () => {
        const index = await fetch(`${app.base}/admin`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(index.status, 307);
        assert.equal(new URL(index.headers.get("location"), app.base).pathname, "/admin/themes");

        const themes = await fetch(`${app.base}/admin/themes`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(themes.status, 200);
        const themesHtml = await themes.text();
        assert.match(themesHtml, /System admin/);
        assert.match(themesHtml, /Theme publishers/);
        for (const href of ["/admin/accounts", "/admin/sites", "/admin/themes"]) {
          assert.ok(themesHtml.includes(`href="${href}"`), `expected shell nav link ${href}`);
        }

        const library = await fetch(`${app.base}/library`, {
          redirect: "manual",
          headers: { cookie },
        });
        assert.equal(library.status, 200);
        const libraryHtml = await library.text();
        assert.match(libraryHtml, /<a\b[^>]*href="\/admin"[^>]*>System admin<\/a>/);
      });
    });
  });
});
