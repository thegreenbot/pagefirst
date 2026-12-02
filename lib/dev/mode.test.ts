import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { assertDevMockSafe, devMockEnabled, devMockForbiddenReason, devMockRequested } from "./mode";

describe("dev-mock mode", () => {
  test("is off unless the flag is set", () => {
    assert.equal(devMockEnabled({}), false);
    assert.equal(devMockEnabled({ PAGEFIRST_DEV_MOCK: "0" }), false);
    assert.equal(devMockRequested({ PAGEFIRST_DEV_MOCK: "" }), false);
  });

  test("turns on locally for each truthy spelling", () => {
    for (const value of ["1", "true", "TRUE", " yes ", "on"]) {
      assert.equal(devMockEnabled({ PAGEFIRST_DEV_MOCK: value, NODE_ENV: "development" }), true, value);
    }
  });

  test("refuses to run with any production signal", () => {
    const flag = { PAGEFIRST_DEV_MOCK: "1" };
    const cases: Record<string, Record<string, string>> = {
      "NODE_ENV is production": { NODE_ENV: "production" },
      "this is a Vercel deployment": { VERCEL: "1" },
      "PAGEFIRST_EDITION is hosted": { PAGEFIRST_EDITION: "Hosted" },
    };
    for (const [reason, extra] of Object.entries(cases)) {
      const env = { ...flag, ...extra };
      assert.equal(devMockForbiddenReason(env), reason);
      assert.throws(() => devMockEnabled(env), /local development only/);
      assert.throws(() => assertDevMockSafe(env), /PAGEFIRST_DEV_MOCK is set but/);
    }
    assert.throws(() => assertDevMockSafe({ ...flag, VERCEL_ENV: "preview" }), /Vercel/);
  });

  test("hosted signals alone are fine when the flag is off", () => {
    assert.doesNotThrow(() => assertDevMockSafe({ NODE_ENV: "production", VERCEL: "1" }));
    assert.equal(devMockEnabled({ NODE_ENV: "production" }), false);
  });
});
