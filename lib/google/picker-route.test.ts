import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { GET } from "@/app/api/google/picker/route";
import { DEV_MOCK_ACCESS_TOKEN } from "@/lib/dev/identity";

const API_KEY = "AIzaSyDUMMYKEY0123456789abcdef";
const PROJECT = "123456789012";
// Allowlisted in .gitleaks.toml. A real client id is not this placeholder.
const OAUTH_MARK = "1234567890-abcdef";
const OAUTH = `${OAUTH_MARK}.apps.googleusercontent.com`;

const ENV_KEYS = [
  "GOOGLE_PICKER_API_KEY",
  "GOOGLE_CLOUD_PROJECT_NUMBER",
  "PAGEFIRST_DEV_MOCK",
  "NODE_ENV",
  "VERCEL",
  "VERCEL_ENV",
  "PAGEFIRST_EDITION",
  "DATABASE_URL",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
] as const;

const saved: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) saved[key] = process.env[key];

function assign(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const key of ENV_KEYS) assign(key, saved[key]);
});

function captureLogs(): { warnings: string[]; restore: () => void } {
  const warnings: string[] = [];
  const errors: string[] = [];
  const logs: string[] = [];
  const warn = console.warn;
  const error = console.error;
  const log = console.log;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(" "));
  console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));
  return {
    warnings,
    restore() {
      console.warn = warn;
      console.error = error;
      console.log = log;
      const leaked = [...warnings, ...errors, ...logs].join("\n");
      assert.equal(leaked.includes("DUMMYKEY"), false);
      assert.equal(leaked.includes(OAUTH_MARK), false);
      assert.equal(leaked.includes(DEV_MOCK_ACCESS_TOKEN), false);
      assert.equal(leaked.includes("ya29."), false);
    },
  };
}

describe("GET /api/google/picker", () => {
  test("says the picker is not configured when both variables are unset", async () => {
    assign("GOOGLE_PICKER_API_KEY", undefined);
    assign("GOOGLE_CLOUD_PROJECT_NUMBER", undefined);
    const logs = captureLogs();
    try {
      const response = await GET(new Request("https://app.pagefirst.io/api/google/picker"));
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: "The Google Picker is not configured." });
      assert.equal(logs.warnings.length, 0);
    } finally {
      logs.restore();
    }
  });

  test("rejects an OAuth client ID or a quoted key before opening the picker", async () => {
    assign("GOOGLE_PICKER_API_KEY", `'${OAUTH}'`);
    assign("GOOGLE_CLOUD_PROJECT_NUMBER", `"${PROJECT}"`);
    const logs = captureLogs();
    try {
      const response = await GET(new Request("https://app.pagefirst.io/api/google/picker", { headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" } }));
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = (await response.json()) as { error?: string; apiKey?: string; accessToken?: string };
      assert.equal(body.apiKey, undefined);
      assert.equal(body.accessToken, undefined);
      assert.match(body.error ?? "", /quoted OAuth client ID/);
      assert.match(body.error ?? "", /wrapped in quotes/);
      assert.equal((body.error ?? "").includes("1234567890-abcdef"), false);
      assert.equal((body.error ?? "").includes(PROJECT), false);
      assert.equal(logs.warnings.length, 1);
      assert.match(logs.warnings[0] ?? "", /"type":"google_picker_config"/);
      assert.equal((logs.warnings[0] ?? "").includes("1234567890-abcdef"), false);
    } finally {
      logs.restore();
    }
  });

  test("still refuses a cross-origin request before it returns a valid key", async () => {
    assign("GOOGLE_PICKER_API_KEY", API_KEY);
    assign("GOOGLE_CLOUD_PROJECT_NUMBER", PROJECT);
    const logs = captureLogs();
    try {
      const response = await GET(new Request("https://app.pagefirst.io/api/google/picker", { headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" } }));
      assert.equal(response.status, 403);
      const body = (await response.json()) as { error?: string; apiKey?: string; accessToken?: string };
      assert.deepEqual(body, { error: "Cross-origin request refused." });
      assert.equal(JSON.stringify(body).includes(API_KEY), false);
      assert.equal(logs.warnings.length, 0);
    } finally {
      logs.restore();
    }
  });

  test("returns the key only to a same-origin signed-in caller, then rate limits", async () => {
    assign("GOOGLE_PICKER_API_KEY", API_KEY);
    assign("GOOGLE_CLOUD_PROJECT_NUMBER", PROJECT);
    assign("PAGEFIRST_DEV_MOCK", "1");
    assign("NODE_ENV", "development");
    assign("VERCEL", undefined);
    assign("VERCEL_ENV", undefined);
    assign("PAGEFIRST_EDITION", undefined);
    assign("DATABASE_URL", undefined);
    assign("KV_REST_API_URL", undefined);
    assign("KV_REST_API_TOKEN", undefined);
    const logs = captureLogs();
    try {
      const request = () =>
        GET(new Request("https://app.pagefirst.io/api/google/picker", { headers: { "sec-fetch-site": "same-origin" } }));
      const first = await request();
      assert.equal(first.status, 200);
      assert.equal(first.headers.get("cache-control"), "no-store");
      const body = (await first.json()) as { apiKey: string; appId: string; accessToken: string };
      assert.equal(body.apiKey, API_KEY);
      assert.equal(body.appId, PROJECT);
      assert.equal(body.accessToken, DEV_MOCK_ACCESS_TOKEN);
      for (let i = 0; i < 29; i += 1) assert.equal((await request()).status, 200);
      const limited = await request();
      assert.equal(limited.status, 429);
      const limitedBody = (await limited.json()) as { error?: string; apiKey?: string; accessToken?: string };
      assert.equal(limitedBody.error, "Too many requests.");
      assert.equal(limitedBody.apiKey, undefined);
      assert.equal(limitedBody.accessToken, undefined);
      assert.equal(JSON.stringify(limitedBody).includes("DUMMYKEY"), false);
      assert.equal(logs.warnings.length, 0);
    } finally {
      logs.restore();
    }
  });
});
