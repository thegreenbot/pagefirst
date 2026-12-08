import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isVerifiedClient, redirectHost } from "./consent";

describe("consent screen helpers", () => {
  test("redirectHost shows host and port, and tolerates junk", () => {
    assert.equal(redirectHost("https://client.example/cb?x=1"), "client.example");
    assert.equal(redirectHost("http://localhost:8123/cb"), "localhost:8123");
    assert.equal(redirectHost("not a url"), "an unknown address");
  });

  test("only allow-listed clients are verified", () => {
    const env = { PAGEFIRST_VERIFIED_OAUTH_CLIENTS: " a , b " };
    assert.equal(isVerifiedClient("a", env), true);
    assert.equal(isVerifiedClient("c", env), false);
    assert.equal(isVerifiedClient("a", {}), false);
  });
});
