import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { configurePicker, pickerErrorMessage, type PickerBuilderSetup } from "@/components/open-doc-picker";

const API_KEY = "AIzaSyDUMMYKEY0123456789_abcdefghijKLMN";
const TOKEN = "ya29.picker-access-token";

function withOrigin(origin: string, run: () => void): void {
  const had = "window" in globalThis;
  const previous = globalThis.window;
  globalThis.window = { location: { origin } } as Window & typeof globalThis;
  try {
    run();
  } finally {
    if (had) globalThis.window = previous;
    else delete (globalThis as { window?: Window }).window;
  }
}

describe("configurePicker", () => {
  test("setOrigin uses the page origin for production, localhost, and preview hosts", () => {
    const origins = [
      "https://app.pagefirst.io",
      "http://localhost:3847",
      "http://127.0.0.1:3847",
      "https://pagefirst-git-feature-team.vercel.app",
    ];
    for (const origin of origins) {
      const seen: Record<string, string> = {};
      const wired: { callback: ((response: { action: string }) => void) | null } = { callback: null };
      const builder: PickerBuilderSetup = {
        setOAuthToken(token) {
          seen.token = token;
        },
        setDeveloperKey(key) {
          seen.key = key;
        },
        setAppId(id) {
          seen.appId = id;
        },
        setOrigin(value) {
          seen.origin = value;
        },
        setCallback(fn) {
          wired.callback = fn;
        },
      };
      const warnings: string[] = [];
      const warn = console.warn;
      console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
      try {
        withOrigin(origin, () => {
          configurePicker(builder, { apiKey: API_KEY, appId: "123456789012", accessToken: TOKEN }, (response) => {
            seen.action = response.action;
          });
        });
        assert.equal(seen.origin, origin);
        assert.equal(seen.key, API_KEY);
        assert.equal(seen.appId, "123456789012");
        assert.equal(seen.token, TOKEN);
        assert.ok(wired.callback);
        wired.callback({ action: "loaded" });
        assert.equal(seen.action, "loaded");
        assert.equal(warnings.length, 0);
      } finally {
        console.warn = warn;
      }
    }
  });
});

describe("pickerErrorMessage", () => {
  test("keeps an actionable config error and strips a key or access token", () => {
    const safe = "GOOGLE_PICKER_API_KEY is wrapped in quotes. Set the browser API key (AIza…) with no surrounding quotes.";
    assert.equal(pickerErrorMessage(new Error(safe)), safe);
    const leaked = pickerErrorMessage(new Error(`picker failed for ${API_KEY} with ${TOKEN}`));
    assert.equal(leaked.includes("DUMMYKEY"), false);
    assert.equal(leaked.includes("ya29."), false);
    assert.match(leaked, /\[redacted\]/);
    assert.equal(pickerErrorMessage("nope"), "Could not open the Google Picker.");
  });
});
