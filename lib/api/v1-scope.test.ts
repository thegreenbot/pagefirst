import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { credentialScope } from "../api-auth";

describe("credential scope", () => {
  test("two users of one OAuth client get different scopes", () => {
    const client = { kind: "oauth", id: "client-1" } as never;
    assert.notEqual(credentialScope(client, "user-a"), credentialScope(client, "user-b"));
  });

  test("the same user and credential is stable", () => {
    const key = { kind: "api_key", id: "k1" } as never;
    assert.equal(credentialScope(key, "u"), credentialScope(key, "u"));
  });
});
