import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { pickerConfig, pickerOffered, readPickerConfig } from "./config";

// Shorter than a live GCP key (AIza plus 35) so secret scanners do not treat the fixture as a credential.
const API_KEY = "AIzaSyDUMMYKEY0123456789abcdef";
const PROJECT = "123456789012";
const OAUTH = "1234567890-abcdef.apps.googleusercontent.com";

function env(apiKey?: string, appId?: string): Record<string, string | undefined> {
  return { GOOGLE_PICKER_API_KEY: apiKey, GOOGLE_CLOUD_PROJECT_NUMBER: appId };
}

describe("readPickerConfig", () => {
  test("stays off when both variables are unset or blank", () => {
    assert.deepEqual(readPickerConfig(env()), { state: "off" });
    assert.deepEqual(readPickerConfig(env("  ", "\n")), { state: "off" });
    assert.equal(pickerOffered(env()), false);
    assert.equal(pickerConfig(env()), null);
  });

  test("reads process.env when no environment is passed", () => {
    const savedKey = process.env.GOOGLE_PICKER_API_KEY;
    const savedProject = process.env.GOOGLE_CLOUD_PROJECT_NUMBER;
    delete process.env.GOOGLE_PICKER_API_KEY;
    delete process.env.GOOGLE_CLOUD_PROJECT_NUMBER;
    try {
      assert.equal(pickerOffered(), false);
      assert.equal(pickerConfig(), null);
      assert.deepEqual(readPickerConfig(), { state: "off" });
    } finally {
      if (savedKey === undefined) delete process.env.GOOGLE_PICKER_API_KEY;
      else process.env.GOOGLE_PICKER_API_KEY = savedKey;
      if (savedProject === undefined) delete process.env.GOOGLE_CLOUD_PROJECT_NUMBER;
      else process.env.GOOGLE_CLOUD_PROJECT_NUMBER = savedProject;
    }
  });

  test("accepts a browser API key and a numeric project number", () => {
    const read = readPickerConfig(env(`  ${API_KEY}  `, ` ${PROJECT} `));
    assert.deepEqual(read, { state: "ready", apiKey: API_KEY, appId: PROJECT });
    assert.deepEqual(pickerConfig(env(API_KEY, PROJECT)), { apiKey: API_KEY, appId: PROJECT });
    assert.equal(pickerOffered(env(API_KEY, PROJECT)), true);
  });

  test("rejects a quoted key, an OAuth client ID, and any other non-key", () => {
    const quoted = readPickerConfig(env(`"${API_KEY}"`, PROJECT));
    assert.equal(quoted.state, "invalid");
    if (quoted.state === "invalid") {
      assert.match(quoted.message, /wrapped in quotes/);
      assert.equal(quoted.message.includes(API_KEY), false);
      assert.equal(quoted.message.includes("DUMMYKEY"), false);
    }

    const quotedOAuth = readPickerConfig(env(`'${OAUTH}'`, PROJECT));
    assert.equal(quotedOAuth.state, "invalid");
    if (quotedOAuth.state === "invalid") {
      assert.match(quotedOAuth.message, /quoted OAuth client ID/);
      assert.equal(quotedOAuth.message.includes("1234567890-abcdef"), false);
    }

    const oauth = readPickerConfig(env("123-abc.Apps.GoogleUserContent.com", PROJECT));
    assert.equal(oauth.state, "invalid");
    if (oauth.state === "invalid") {
      assert.match(oauth.message, /OAuth client ID/);
      assert.equal(oauth.message.includes("123-abc"), false);
    }

    const lookalike = readPickerConfig(env("notapps.googleusercontent.com", PROJECT));
    assert.equal(lookalike.state, "invalid");
    if (lookalike.state === "invalid") assert.doesNotMatch(lookalike.message, /is an OAuth client ID/);

    const embedded = readPickerConfig(env("evil.example/123-abc.apps.googleusercontent.com", PROJECT));
    assert.equal(embedded.state, "invalid");
    if (embedded.state === "invalid") assert.doesNotMatch(embedded.message, /is an OAuth client ID/);

    const short = readPickerConfig(env("x", PROJECT));
    assert.equal(short.state, "invalid");
    if (short.state === "invalid") assert.equal(short.message.includes(" x"), false);

    const malformed = readPickerConfig(env("not-a-key-at-all-xyz", PROJECT));
    assert.equal(malformed.state, "invalid");
    if (malformed.state === "invalid") {
      assert.match(malformed.message, /starting with AIza/);
      assert.equal(malformed.message.includes("not-a-key-at-all-xyz"), false);
    }

    assert.equal(pickerConfig(env(OAUTH, PROJECT)), null);
    assert.equal(pickerOffered(env(OAUTH, PROJECT)), true);
  });

  test("rejects a missing, quoted, or non-numeric project number", () => {
    const missing = readPickerConfig(env(API_KEY, undefined));
    assert.equal(missing.state, "invalid");
    if (missing.state === "invalid") assert.match(missing.message, /GOOGLE_CLOUD_PROJECT_NUMBER/);

    const quoted = readPickerConfig(env(API_KEY, `"${PROJECT}"`));
    assert.equal(quoted.state, "invalid");
    if (quoted.state === "invalid") {
      assert.match(quoted.message, /wrapped in quotes/);
      assert.equal(quoted.message.includes(PROJECT), false);
    }

    const projectId = readPickerConfig(env(API_KEY, "pagefirst-prod"));
    assert.equal(projectId.state, "invalid");
    if (projectId.state === "invalid") {
      assert.match(projectId.message, /digits only/);
      assert.equal(projectId.message.includes("pagefirst-prod"), false);
    }
  });

  test("names every problem when the key and the project number are both wrong", () => {
    const read = readPickerConfig(env("", "pagefirst-prod"));
    assert.equal(read.state, "invalid");
    if (read.state === "invalid") {
      assert.match(read.message, /GOOGLE_PICKER_API_KEY/);
      assert.match(read.message, /digits only/);
      assert.equal(read.message.includes("pagefirst-prod"), false);
    }
  });
});
