import { test } from "node:test";
import assert from "node:assert/strict";
import { signMediaToken, verifyMediaToken } from "./media-token";

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

test("a fresh token verifies to its owner key", () => {
  const token = signMediaToken("m_abcd1234", "sub:aaa");
  assert.equal(verifyMediaToken("m_abcd1234", token), "sub:aaa");
});

test("a token is bound to its media id", () => {
  const token = signMediaToken("m_abcd1234", "sub:aaa");
  assert.equal(verifyMediaToken("m_zzzz9999", token), null);
});

test("a token expires after 60 seconds", () => {
  const now = Date.now();
  const token = signMediaToken("m_abcd1234", "sub:aaa", now);
  assert.equal(verifyMediaToken("m_abcd1234", token, now + 59_000), "sub:aaa");
  assert.equal(verifyMediaToken("m_abcd1234", token, now + 62_000), null);
});

test("a swapped owner or tampered signature is refused", () => {
  const [, exp, sig] = signMediaToken("m_abcd1234", "sub:aaa").split(".");
  const other = Buffer.from("sub:bbb").toString("base64url");
  assert.equal(verifyMediaToken("m_abcd1234", `${other}.${exp}.${sig}`), null);
  assert.equal(verifyMediaToken("m_abcd1234", "garbage"), null);
  assert.equal(verifyMediaToken("m_abcd1234", `a.b.c`), null);
});
