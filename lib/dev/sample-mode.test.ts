import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { sampleModeEnabled } from "./sample-mode";

const KEYS = ["PAGEFIRST_DEV_SAMPLE", "NODE_ENV", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "VERCEL", "VERCEL_ENV"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const env = process.env as Record<string, string | undefined>;

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete env[key];
    else env[key] = saved[key];
  }
});

function reset(nodeEnv: string): void {
  for (const key of KEYS) delete env[key];
  env.NODE_ENV = nodeEnv;
}

test("sample pages need the explicit dev flag", () => {
  reset("test");
  assert.equal(sampleModeEnabled(), false);
  env.PAGEFIRST_DEV_SAMPLE = "1";
  assert.equal(sampleModeEnabled(), true);
});

test("sample pages never turn on in production, even with the flag", () => {
  reset("production");
  env.PAGEFIRST_DEV_SAMPLE = "1";
  assert.equal(sampleModeEnabled(), false);
});

test("sample pages never turn on when Google is configured", () => {
  reset("test");
  env.PAGEFIRST_DEV_SAMPLE = "1";
  env.GOOGLE_CLIENT_ID = "id";
  env.GOOGLE_CLIENT_SECRET = "secret";
  assert.equal(sampleModeEnabled(), false);
});
