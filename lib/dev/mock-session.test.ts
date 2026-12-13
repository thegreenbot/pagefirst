import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { DevBanner } from "@/components/dev-banner";
import { POST } from "@/app/api/dev/reset/route";
import { GET as domainsGet } from "@/app/api/site/domains/route";
import { GET as usageGet } from "@/app/api/site/usage/route";
import { devMockDocs } from "@/lib/dev/docs";
import { DEV_MOCK_ACCESS_TOKEN, DEV_MOCK_SITE_ID, DEV_MOCK_SUB } from "@/lib/dev/identity";
import { devMockEnabled } from "@/lib/dev/mode";
import { resetDevMock } from "@/lib/dev/reset";
import { isSample } from "@/lib/service/pages";
import type { ServiceContext } from "@/lib/service/context";
import { getAccessToken, getSessionSub, serverSessionsEnabled } from "@/lib/session";
import { requireSite } from "@/lib/site/request";
import { applyChange, previewChange } from "@/lib/site/theme-preview";
import { clearPackageCache, lockedPackage, readPresentation, readSiteTheme, renderContextFor, savePresentation, siteForOwner, updateSiteTheme } from "@/lib/site/theme-config";
import { createPage, listPages, sessionContext } from "@/lib/store";
import { googleSource } from "@/lib/testing/source";

const KEYS = ["PAGEFIRST_DEV_MOCK", "PAGEFIRST_DEV_SAMPLE", "NODE_ENV", "DATABASE_URL", "TOKEN_ENCRYPTION_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "PAGEFIRST_EDITION", "VERCEL", "VERCEL_ENV"] as const;
const savedEnv = KEYS.map((key) => [key, process.env[key]] as const);
const encryptionKey = Buffer.alloc(32, 7).toString("base64");

function assignEnv(key: string, value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

function restoreEnv(): void {
  for (const [key, value] of savedEnv) assignEnv(key, value);
}

function enableMock(): void {
  process.env.PAGEFIRST_DEV_MOCK = "1";
  assignEnv("NODE_ENV", "development");
  delete process.env.DATABASE_URL;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.TOKEN_ENCRYPTION_KEY;
  delete process.env.PAGEFIRST_EDITION;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
}

afterEach(() => {
  restoreEnv();
  resetDevMock();
});

describe("server sessions when dev-mock is off", () => {
  test("serverSessionsEnabled ignores the flag and still needs Postgres, the encryption key and Google", () => {
    const cases: { env: Record<string, string | undefined>; expected: boolean }[] = [
      { env: {}, expected: false },
      { env: { DATABASE_URL: "postgres://127.0.0.1/pagefirst" }, expected: false },
      {
        env: { DATABASE_URL: "postgres://127.0.0.1/pagefirst", TOKEN_ENCRYPTION_KEY: encryptionKey, GOOGLE_CLIENT_ID: "id" },
        expected: false,
      },
      {
        env: {
          DATABASE_URL: "postgres://127.0.0.1/pagefirst",
          TOKEN_ENCRYPTION_KEY: encryptionKey,
          GOOGLE_CLIENT_ID: "id",
          GOOGLE_CLIENT_SECRET: "secret",
        },
        expected: true,
      },
    ];
    for (const flag of [undefined, "1"] as const) {
      for (const { env, expected } of cases) {
        restoreEnv();
        for (const key of ["DATABASE_URL", "TOKEN_ENCRYPTION_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "PAGEFIRST_EDITION", "VERCEL", "VERCEL_ENV"] as const) {
          delete process.env[key];
        }
        for (const [key, value] of Object.entries(env)) if (value !== undefined) process.env[key] = value;
        if (flag === undefined) delete process.env.PAGEFIRST_DEV_MOCK;
        else process.env.PAGEFIRST_DEV_MOCK = flag;
        assignEnv("NODE_ENV", "development");
        assert.equal(serverSessionsEnabled(), expected, `${flag ?? "off"} ${JSON.stringify(env)}`);
      }
    }
  });

  test("getSessionSub stays null and getAccessToken still reads the session cookie", async () => {
    delete process.env.PAGEFIRST_DEV_MOCK;
    delete process.env.DATABASE_URL;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    assert.equal(serverSessionsEnabled(), false);
    assert.equal(await getSessionSub(), null);
    await assert.rejects(getAccessToken(), /outside a request scope/);
  });

  test("sample mode requires an explicit local flag even without Google credentials", () => {
    delete process.env.PAGEFIRST_DEV_MOCK;
    delete process.env.PAGEFIRST_DEV_SAMPLE;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    const ctx: ServiceContext = { actor: { sub: null, client: "ui" }, source: googleSource(null), requestId: "r" };
    assert.equal(isSample(ctx), false);
  });

  test("the dev banner and the reset route are absent", async () => {
    delete process.env.PAGEFIRST_DEV_MOCK;
    // The root layout renders the banner only when dev-mock is on.
    assert.equal(devMockEnabled(), false);
    const response = await POST(new NextRequest("http://127.0.0.1:3847/api/dev/reset", { method: "POST" }));
    assert.equal(response.status, 404);
  });

  test("theme routes still refuse a site when there is no database", async () => {
    delete process.env.PAGEFIRST_DEV_MOCK;
    delete process.env.DATABASE_URL;
    await assert.rejects(requireSite(new Request("http://127.0.0.1/api/site/theme"), "site-theme"), /outside a request scope/);
    await assert.rejects(usageGet(new Request("http://127.0.0.1/api/site/usage")), /outside a request scope/);
    await assert.rejects(domainsGet(new Request("http://127.0.0.1/api/site/domains")), /outside a request scope/);
    assert.equal((await renderContextFor(DEV_MOCK_SUB, "doc")).config, null);
  });
});

describe("dev-mock sign-in", () => {
  test("getAccessToken and getSessionSub return the fixed local user, and skip a configured server session", async () => {
    enableMock();
    assert.equal(await getSessionSub(), DEV_MOCK_SUB);
    assert.equal(await getAccessToken(), DEV_MOCK_ACCESS_TOKEN);
    assert.equal(await getSessionSub(), await getAccessToken().then(() => getSessionSub()));

    process.env.DATABASE_URL = "postgres://127.0.0.1:1/no-such-database";
    process.env.TOKEN_ENCRYPTION_KEY = encryptionKey;
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    assert.equal(serverSessionsEnabled(), true);
    const started = Date.now();
    assert.equal(await getAccessToken(), DEV_MOCK_ACCESS_TOKEN);
    assert.equal(await getSessionSub(), DEV_MOCK_SUB);
    assert.ok(Date.now() - started < 2000, "the mock user must not open a database connection");
  });

  test("a production flag does not become the mock user", async () => {
    process.env.PAGEFIRST_DEV_MOCK = "1";
    assignEnv("NODE_ENV", "production");
    await assert.rejects(getAccessToken(), /local development only/);
    await assert.rejects(getSessionSub(), /local development only/);
  });

  test("the editor context is that user, writing to the mock Docs, and reset restores the seed library", async () => {
    enableMock();
    const ctx = await sessionContext();
    assert.equal(ctx.actor.sub, DEV_MOCK_SUB);
    assert.equal(ctx.source.accessToken, DEV_MOCK_ACCESS_TOKEN);
    assert.equal(isSample(ctx), false);
    const seeded = (await listPages()).pages.length;
    assert.ok(seeded >= 15, `expected the seed library, got ${seeded}`);
    const created = await createPage("Notes");
    assert.equal(created.sample, false);
    assert.equal((await listPages()).sample, false);
    assert.equal((await listPages()).pages.length, seeded + 1);

    resetDevMock();
    assert.equal((await listPages()).pages.length, seeded);
    assert.equal(devMockDocs().has(created.page.fileId), false);
    assert.equal(devMockDocs().has("default-every-block"), true);
  });
});

describe("dev-mock site theme without a database", () => {
  test("the mock user's theme and presentation stay in memory, and another user still has none", async () => {
    enableMock();
    const site = await siteForOwner(DEV_MOCK_SUB);
    assert.equal(site, DEV_MOCK_SITE_ID);
    assert.equal((await readSiteTheme(site)).themeName, "@pagefirst/default");

    await updateSiteTheme(site, { tokens: { "color-brand": "#123456" }, customCss: ".x{color:red}" });
    await savePresentation(site, "doc1", { template: "page", sectionStyles: { s1: ["dark"] } });

    const rendered = await renderContextFor(DEV_MOCK_SUB, "doc1");
    assert.equal(rendered.config?.tokens["color-brand"], "#123456");
    assert.equal(rendered.config?.customCss, ".x{color:red}");
    assert.deepEqual(rendered.presentation, { template: "page", sectionStyles: { s1: ["dark"] } });
    assert.equal(rendered.theme.manifest.name, "@pagefirst/default");
    assert.equal((await renderContextFor(null, "doc1")).config, null);
    assert.equal((await renderContextFor("someone-else", "doc1")).config, null);

    const gate = await requireSite(new Request("http://127.0.0.1/api/site/theme"), "site-theme", "admin");
    assert.equal(gate.ok, true);
    if (gate.ok) assert.equal(gate.siteId, DEV_MOCK_SITE_ID);
    const other = await requireSite(new Request("http://127.0.0.1/api/site/theme", { headers: { "x-pagefirst-site": "site_other" } }), "site-theme");
    assert.equal(other.ok, false);
    if (!other.ok) assert.equal(other.response.status, 404);

    const usage = await usageGet(new Request("http://127.0.0.1/api/site/usage"));
    assert.equal(usage.status, 200);
    assert.equal((await usage.json()).livePages, 0);
    const domains = await domainsGet(new Request("http://127.0.0.1/api/site/domains"));
    assert.equal(domains.status, 200);
    assert.deepEqual((await domains.json()).domains, []);
  });

  test("a page render finds the bundled theme after the in-process snapshot cache is dropped", async () => {
    enableMock();
    const first = await renderContextFor(DEV_MOCK_SUB, "doc1");
    assert.equal(first.config?.themeName, "@pagefirst/default");
    clearPackageCache();
    const again = await renderContextFor(DEV_MOCK_SUB, "doc1");
    assert.equal(again.theme.manifest.name, "@pagefirst/default");
    assert.equal(again.config?.lock.integrity, first.config?.lock.integrity);
    clearPackageCache();
    assert.equal((await lockedPackage(first.config!.lock.integrity)).manifest.name, "@pagefirst/default");
  });

  test("the theme switcher can preview and apply a bundled theme", async () => {
    enableMock();
    const site = await siteForOwner(DEV_MOCK_SUB);
    const preview = await previewChange(site, { themeName: "@pagefirst/editorial" }, { loadPage: async () => null });
    assert.equal(preview.report.sampled, 0);
    assert.equal(preview.report.to.theme, "@pagefirst/editorial");
    const applied = await applyChange(site, preview.id);
    assert.equal(applied.config.themeName, "@pagefirst/editorial");
    assert.equal(applied.republish.length, 0);
    assert.equal((await renderContextFor(DEV_MOCK_SUB, "doc1")).theme.manifest.name, "@pagefirst/editorial");
  });

  test("sign out / reset clears the theme, and the banner posts to that route", async () => {
    enableMock();
    const site = await siteForOwner(DEV_MOCK_SUB);
    await updateSiteTheme(site, { tokens: { "color-brand": "#123456" } });
    await savePresentation(site, "doc1", { sectionStyles: { s1: ["highlight"] } });
    await createPage("Notes");

    const html = renderToStaticMarkup(createElement(DevBanner));
    assert.match(html, /Sign out \/ reset/);
    assert.match(html, /action="\/api\/dev\/reset"/);
    assert.match(html, /method="post"/);

    const response = await POST(new NextRequest("http://127.0.0.1:3847/api/dev/reset", { method: "POST", headers: { host: "127.0.0.1:3847" } }));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "http://127.0.0.1:3847/library");

    assert.equal((await readSiteTheme(site)).themeName, "@pagefirst/default");
    assert.equal((await readSiteTheme(site)).tokens["color-brand"], undefined);
    assert.deepEqual(await readPresentation(site, "doc1"), { template: "page", sectionStyles: {} });
    const pages = (await listPages()).pages;
    assert.ok(pages.length >= 15);
    assert.equal(pages.some((p) => p.title === "Notes"), false);
  });
});
