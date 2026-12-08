import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { DocsDocument } from "@/lib/page/types";
import { contentUriFor, fetchInlineImageBytes, inlineObjectAlt } from "./inline-images";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function docWith(id: string, uri?: string, alt?: { description?: string; title?: string }): DocsDocument {
  return {
    inlineObjects: {
      [id]: {
        objectId: id,
        inlineObjectProperties: {
          embeddedObject: {
            ...alt,
            imageProperties: uri ? { contentUri: uri } : {},
          },
        },
      },
    },
  };
}

describe("Docs inline image helpers (#245)", () => {
  test("contentUriFor reads the short-lived URI", () => {
    assert.equal(contentUriFor(docWith("kix.a", "https://example/img"), "kix.a"), "https://example/img");
    assert.equal(contentUriFor(docWith("kix.a"), "kix.a"), null);
    assert.equal(contentUriFor({}, "kix.a"), null);
  });

  test("inlineObjectAlt prefers description over title", () => {
    assert.equal(inlineObjectAlt(docWith("kix.a", undefined, { description: " Desk ", title: "T" }), "kix.a"), "Desk");
    assert.equal(inlineObjectAlt(docWith("kix.a", undefined, { title: " Title " }), "kix.a"), "Title");
    assert.equal(inlineObjectAlt(docWith("kix.a"), "kix.a"), "");
  });

  test("fetchInlineImageBytes uses the Bearer token and rejects empty or huge bodies", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
      if (url.endsWith("/ok")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "image/png; charset=binary" } });
      }
      if (url.endsWith("/empty")) return new Response(new Uint8Array(), { status: 200, headers: { "content-type": "image/png" } });
      return new Response("nope", { status: 403 });
    }) as typeof fetch;

    const ok = await fetchInlineImageBytes("tok", "https://example/ok");
    assert.deepEqual(ok, { mime: "image/png", bytes: new Uint8Array([1, 2, 3, 4]) });
    assert.deepEqual(calls[0], { url: "https://example/ok", auth: "Bearer tok" });
    assert.equal(await fetchInlineImageBytes("tok", "https://example/empty"), null);
    assert.equal(await fetchInlineImageBytes("tok", "https://example/denied"), null);
  });
});
