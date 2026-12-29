import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appOrigin, editorEntryUrl, hostnameFrom, normalizePath, originFromEnv } from "./hosts";

describe("host helpers", () => {
  test("hostnameFrom strips whitespace, case, trailing dot, and port", () => {
    assert.equal(hostnameFrom("  APP.Pagefirst.IO:443 "), "app.pagefirst.io");
    assert.equal(hostnameFrom("APP.Pagefirst.IO."), "app.pagefirst.io");
    assert.equal(hostnameFrom("[::1]:3847"), "::1");
    assert.equal(hostnameFrom("[::1"), "[::1");
    assert.equal(hostnameFrom(""), "");
  });

  test("originFromEnv accepts http(s) origins and rejects blanks or non-http schemes", () => {
    assert.equal(originFromEnv("https://app.pagefirst.io/"), "https://app.pagefirst.io");
    assert.equal(originFromEnv("http://127.0.0.1:3847/path"), "http://127.0.0.1:3847");
    assert.equal(originFromEnv("   "), null);
    assert.equal(originFromEnv(undefined), null);
    assert.equal(originFromEnv("ftp://example.com"), null);
    assert.equal(originFromEnv("not a url"), null);
  });

  test("appOrigin reads APP_URL from the provided env", () => {
    assert.equal(appOrigin({ APP_URL: "https://app.pagefirst.io/" }), "https://app.pagefirst.io");
    assert.equal(appOrigin({}), null);
  });

  test("normalizePath strips trailing slashes and guards malformed paths", () => {
    assert.equal(normalizePath("/"), "/");
    assert.equal(normalizePath("/library/"), "/library");
    assert.equal(normalizePath("/a/b///"), "/a/b");
    assert.equal(normalizePath("//evil.example"), "/");
    assert.equal(normalizePath("/a\\b"), "/");
    assert.equal(normalizePath("relative"), "/");
  });

  test("editorEntryUrl always points at / with optional google query parameter", () => {
    assert.equal(editorEntryUrl("https://app.pagefirst.io").toString(), "https://app.pagefirst.io/");
    assert.equal(editorEntryUrl("https://app.pagefirst.io", "denied").toString(), "https://app.pagefirst.io/?google=denied");
  });
});
