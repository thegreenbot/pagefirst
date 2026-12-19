import assert from "node:assert/strict";
import test from "node:test";
import { MEDIA_TOKEN_TTL_SECONDS, signMediaQuery, verifyMediaToken } from "./media-token";

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const params = (query: string) => new URLSearchParams(query.slice(1));
const NOW = 1_800_000_000_000;

test("a fresh token opens its own image for its owner", () => {
  const query = signMediaQuery("m_abcd1234", "sub:aaa", NOW);
  assert.equal(verifyMediaToken("m_abcd1234", params(query), NOW + 1000), "sub:aaa");
});

test("a token expires after the TTL and cannot be dated later than the TTL", () => {
  const query = signMediaQuery("m_abcd1234", "sub:aaa", NOW);
  assert.equal(verifyMediaToken("m_abcd1234", params(query), NOW + (MEDIA_TOKEN_TTL_SECONDS + 1) * 1000), null);
  const forged = params(query);
  forged.set("e", String(Math.floor(NOW / 1000) + 3600));
  assert.equal(verifyMediaToken("m_abcd1234", forged, NOW), null);
});

test("a token is scoped to one media id and one owner", () => {
  const query = signMediaQuery("m_abcd1234", "sub:aaa", NOW);
  assert.equal(verifyMediaToken("m_other123", params(query), NOW), null);
  const swapped = params(query);
  swapped.set("o", "sub:bbb");
  assert.equal(verifyMediaToken("m_abcd1234", swapped, NOW), null);
});

test("missing or garbled tokens are refused", () => {
  assert.equal(verifyMediaToken("m_abcd1234", new URLSearchParams(), NOW), null);
  assert.equal(verifyMediaToken("m_abcd1234", new URLSearchParams("o=x&e=nope&s=y"), NOW), null);
});
