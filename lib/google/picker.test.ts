import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "@/app/api/google/picker/route";
import { pickerConfig, pickerOffered, readPickerConfig } from "./config";
import { configureDocPicker, configureFolderView, type FolderViewLike, type PickerBuilderLike, type PickerResponse } from "./picker-builder";
import { DEV_MOCK_ACCESS_TOKEN } from "@/lib/dev/identity";

const KEY = "AIzaSyTestPickerKey";
const PROJECT = "123456789012";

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

const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function assignEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

function usePickerEnv(apiKey: string | undefined, appId: string | undefined): void {
  assignEnv("GOOGLE_PICKER_API_KEY", apiKey);
  assignEnv("GOOGLE_CLOUD_PROJECT_NUMBER", appId);
}

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) assignEnv(key, saved[key]);
});

async function warningsDuring(run: () => Promise<void>): Promise<string[]> {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    await run();
    return warnings;
  } finally {
    console.warn = original;
  }
}

function pickerRequest(headers?: HeadersInit): Request {
  return new Request("https://app.pagefirst.io/api/google/picker", { headers });
}

describe("readPickerConfig", () => {
  test("accepts an AIza key and a numeric project number", () => {
    usePickerEnv(`  ${KEY}  `, ` ${PROJECT} `);
    assert.deepEqual(readPickerConfig(), { ok: true, apiKey: KEY, appId: PROJECT });
    assert.deepEqual(pickerConfig(), { apiKey: KEY, appId: PROJECT });
    assert.equal(pickerOffered(), true);
  });

  test("treats blank values as not configured", () => {
    usePickerEnv("   ", undefined);
    const read = readPickerConfig();
    assert.equal(read.ok, false);
    if (!read.ok) assert.equal(read.problem, "missing");
    assert.equal(pickerConfig(), null);
    assert.equal(pickerOffered(), false);

    usePickerEnv(KEY, "  ");
    assert.equal(pickerOffered(), false);
    assert.equal(readPickerConfig().ok, false);
  });

  test("rejects a quoted key, an OAuth client id, and a non-AIza value", () => {
    usePickerEnv(`"${KEY}"`, PROJECT);
    const quoted = readPickerConfig();
    assert.equal(quoted.ok, false);
    if (!quoted.ok) {
      assert.equal(quoted.problem, "api_key_quoted");
      assert.match(quoted.error, /quotation marks/);
      assert.equal(quoted.error.includes(KEY), false);
    }
    assert.equal(pickerConfig(), null);
    assert.equal(pickerOffered(), true);

    usePickerEnv("test-client.apps.googleusercontent.com", PROJECT);
    const client = readPickerConfig();
    assert.equal(client.ok, false);
    if (!client.ok) assert.equal(client.problem, "api_key_client_id");

    usePickerEnv("https://evil.example/?q=apps.googleusercontent.com", PROJECT);
    const lookalike = readPickerConfig();
    assert.equal(lookalike.ok, false);
    if (!lookalike.ok) assert.equal(lookalike.problem, "api_key_format");

    usePickerEnv("not-a-browser-key", PROJECT);
    const format = readPickerConfig();
    assert.equal(format.ok, false);
    if (!format.ok) assert.equal(format.problem, "api_key_format");

    usePickerEnv("AIza", PROJECT);
    assert.equal(readPickerConfig().ok, false);
  });

  test("rejects a project id and a quoted project number", () => {
    usePickerEnv(KEY, "pagefirst-prod");
    const id = readPickerConfig();
    assert.equal(id.ok, false);
    if (!id.ok) {
      assert.equal(id.problem, "project_number");
      assert.match(id.error, /numeric Cloud project number/);
    }

    usePickerEnv(KEY, `"${PROJECT}"`);
    const quoted = readPickerConfig();
    assert.equal(quoted.ok, false);
    if (!quoted.ok) assert.equal(quoted.problem, "project_number_quoted");

    usePickerEnv(KEY, "12345");
    assert.equal(readPickerConfig().ok, false);
  });
});

describe("GET /api/google/picker", () => {
  test("returns 503 without a warning when the picker is not configured", async () => {
    usePickerEnv(undefined, undefined);
    const warnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest());
      assert.equal(response.status, 503);
      const body = (await response.json()) as { error?: string; apiKey?: string };
      assert.equal(body.error, "The Google Picker is not configured.");
      assert.equal(body.apiKey, undefined);
    });
    assert.deepEqual(warnings, []);
  });

  test("rejects a quoted key with a warning that does not contain the key", async () => {
    usePickerEnv(`'${KEY}'`, PROJECT);
    const warnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest({ "sec-fetch-site": "same-origin" }));
      assert.equal(response.status, 503);
      const body = (await response.json()) as { error: string; apiKey?: string };
      assert.match(body.error, /quotation marks/);
      assert.equal(body.error.includes(KEY), false);
      assert.equal(body.apiKey, undefined);
    });
    assert.equal(warnings.length, 1);
    const warning = warnings[0] ?? "";
    assert.match(warning, /"problem":"api_key_quoted"/);
    assert.equal(warning.includes(KEY), false);
  });

  test("rejects an OAuth client id and a project id before opening the picker", async () => {
    usePickerEnv("123-abc.apps.googleusercontent.com", PROJECT);
    const clientWarnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest());
      assert.equal(response.status, 503);
      const body = (await response.json()) as { error: string };
      assert.match(body.error, /OAuth client id/);
    });
    assert.match(clientWarnings[0] ?? "", /api_key_client_id/);

    usePickerEnv("not-a-key", PROJECT);
    const formatWarnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest());
      assert.equal(response.status, 503);
      assert.match(((await response.json()) as { error: string }).error, /starting with AIza/);
    });
    assert.match(formatWarnings[0] ?? "", /api_key_format/);

    usePickerEnv(KEY, "pagefirst-prod");
    const projectWarnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest());
      assert.equal(response.status, 503);
      const body = (await response.json()) as { error: string };
      assert.match(body.error, /project number/);
      assert.equal(JSON.stringify(body).includes(KEY), false);
    });
    const projectWarning = projectWarnings[0] ?? "";
    assert.match(projectWarning, /"problem":"project_number"/);
    assert.equal(projectWarning.includes(KEY), false);
  });

  test("refuses a cross-origin request once the config is valid", async () => {
    usePickerEnv(KEY, PROJECT);
    const warnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest({ origin: "https://evil.example", "sec-fetch-site": "cross-site" }));
      assert.equal(response.status, 403);
      const body = (await response.json()) as { error: string; apiKey?: string };
      assert.match(body.error, /Cross-origin/);
      assert.equal(body.apiKey, undefined);
    });
    assert.deepEqual(warnings, []);
  });

  test("returns the key, project number, and caller token for a same-origin mock session", async () => {
    usePickerEnv(KEY, PROJECT);
    assignEnv("PAGEFIRST_DEV_MOCK", "1");
    assignEnv("NODE_ENV", "development");
    assignEnv("VERCEL", undefined);
    assignEnv("VERCEL_ENV", undefined);
    assignEnv("PAGEFIRST_EDITION", undefined);
    assignEnv("DATABASE_URL", undefined);
    assignEnv("KV_REST_API_URL", undefined);
    assignEnv("KV_REST_API_TOKEN", undefined);
    const warnings = await warningsDuring(async () => {
      const response = await GET(pickerRequest({ "sec-fetch-site": "same-origin" }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await response.json(), { apiKey: KEY, appId: PROJECT, accessToken: DEV_MOCK_ACCESS_TOKEN });
    });
    assert.deepEqual(warnings, []);
  });
});

describe("configureDocPicker", () => {
  function recording(): {
    builder: PickerBuilderLike;
    calls: string[];
    args: Map<string, unknown>;
    fire: (response: PickerResponse) => void;
  } {
    const calls: string[] = [];
    const args = new Map<string, unknown>();
    let callback: ((response: PickerResponse) => void) | null = null;
    const builder: PickerBuilderLike = {
      addView(view) {
        calls.push("addView");
        args.set("addView", view);
        return builder;
      },
      setOAuthToken(token) {
        calls.push("setOAuthToken");
        args.set("setOAuthToken", token);
        return builder;
      },
      setDeveloperKey(key) {
        calls.push("setDeveloperKey");
        args.set("setDeveloperKey", key);
        return builder;
      },
      setAppId(id) {
        calls.push("setAppId");
        args.set("setAppId", id);
        return builder;
      },
      setOrigin(origin) {
        calls.push("setOrigin");
        args.set("setOrigin", origin);
        return builder;
      },
      setCallback(next) {
        callback = next;
        calls.push("setCallback");
        return builder;
      },
      build() {
        calls.push("build");
        return {
          setVisible(visible) {
            calls.push(`setVisible:${String(visible)}`);
          },
        };
      },
    };
    return {
      builder,
      calls,
      args,
      fire(response) {
        if (!callback) throw new Error("callback was not set");
        callback(response);
      },
    };
  }

  test("sets the developer key, app id, token, and page origin", () => {
    const recorded = recording();
    const view = { kind: "docs" };
    const dialog = configureDocPicker(recorded.builder, {
      view,
      accessToken: "token-1",
      apiKey: KEY,
      appId: PROJECT,
      origin: "https://app.pagefirst.io/",
      pickedAction: "picked",
      onPicked() {},
      onSettled() {},
    });
    dialog.setVisible(true);
    assert.deepEqual(recorded.calls, [
      "addView",
      "setOAuthToken",
      "setDeveloperKey",
      "setAppId",
      "setOrigin",
      "setCallback",
      "build",
      "setVisible:true",
    ]);
    assert.equal(recorded.args.get("addView"), view);
    assert.equal(recorded.args.get("setOAuthToken"), "token-1");
    assert.equal(recorded.args.get("setDeveloperKey"), KEY);
    assert.equal(recorded.args.get("setAppId"), PROJECT);
    assert.equal(recorded.args.get("setOrigin"), "https://app.pagefirst.io");
  });

  test("navigates when a doc is picked and ignores the loaded event", () => {
    const recorded = recording();
    const picked: string[] = [];
    let settled = 0;
    configureDocPicker(recorded.builder, {
      view: "docs",
      accessToken: "token-1",
      apiKey: KEY,
      appId: PROJECT,
      origin: "https://app.pagefirst.io",
      pickedAction: "picked",
      onPicked(fileId) {
        picked.push(fileId);
      },
      onSettled() {
        settled += 1;
      },
    });
    recorded.fire({ action: "loaded" });
    assert.deepEqual(picked, []);
    assert.equal(settled, 0);
    recorded.fire({ action: "cancel" });
    assert.deepEqual(picked, []);
    assert.equal(settled, 1);
    recorded.fire({ action: "picked", docs: [{ id: "doc-1" }] });
    assert.deepEqual(picked, ["doc-1"]);
    assert.equal(settled, 2);
    recorded.fire({ action: "picked" });
    assert.deepEqual(picked, ["doc-1"]);
    assert.equal(settled, 3);
  });
});

describe("configureFolderView", () => {
  test("enables folder selection and limits the view to folders", () => {
    const calls: string[] = [];
    const view: FolderViewLike = {
      setSelectFolderEnabled(enabled) {
        calls.push(`select:${String(enabled)}`);
        return view;
      },
      setMimeTypes(mime) {
        calls.push(`mime:${mime}`);
        return view;
      },
      setIncludeFolders(include) {
        calls.push(`include:${String(include)}`);
        return view;
      },
    };
    configureFolderView(view);
    assert.deepEqual(calls, ["select:true", "mime:application/vnd.google-apps.folder", "include:true"]);
  });
});
