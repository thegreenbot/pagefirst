import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getAppVersion } from "@/lib/app-version";
import packageJson from "@/package.json";

const envKeys = ["VERCEL_GIT_COMMIT_SHA", "GITHUB_SHA", "CF_PAGES_COMMIT_SHA"] as const;
const saved: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};

afterEach(() => {
  for (const key of envKeys) {
    if (key in saved) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      delete saved[key];
    }
  }
});

function setEnv(key: (typeof envKeys)[number], value: string | undefined) {
  if (!(key in saved)) saved[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test("getAppVersion uses package.json semver", () => {
  for (const key of envKeys) setEnv(key, undefined);
  const info = getAppVersion();
  assert.equal(info.version, packageJson.version);
  assert.equal(info.commit, null);
  assert.equal(info.label, `v${packageJson.version}`);
});

test("getAppVersion prefers Vercel commit SHA when present", () => {
  setEnv("VERCEL_GIT_COMMIT_SHA", "ABCDEF1234567890");
  setEnv("GITHUB_SHA", "111111122222223333333");
  const info = getAppVersion();
  assert.equal(info.commit, "abcdef1");
  assert.equal(info.label, `v${packageJson.version} · abcdef1`);
});
