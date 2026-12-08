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

    const ok = await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/ok");
    assert.deepEqual(ok, { mime: "image/png", bytes: new Uint8Array([1, 2, 3, 4]) });
    assert.deepEqual(calls[0], { url: "https://lh3.googleusercontent.com/ok", auth: "Bearer tok" });
    assert.equal(await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/empty"), null);
    assert.equal(await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/denied"), null);
  });

  test("never sends the token to a host that is not a Google image host", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    for (const uri of ["https://evil.example/img", "http://lh3.googleusercontent.com/img", "https://googleusercontent.com.evil.example/img", "https://user:pw@lh3.googleusercontent.com/img", "not a url"]) {
      assert.equal(await fetchInlineImageBytes("tok", uri), null, uri);
    }
    assert.deepEqual(calls, []);
  });

  test("a redirect off the allow-list is refused, one inside it is followed", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/away")) return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
      if (url.endsWith("/near")) return new Response(null, { status: 302, headers: { location: "https://lh4.googleusercontent.com/img" } });
      return new Response(new Uint8Array([9]), { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;
    assert.equal(await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/away"), null);
    assert.ok(!calls.some((url) => url.includes("evil.example")), "the bad host was never contacted");
    assert.deepEqual((await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/near"))?.mime, "image/jpeg");
  });

  test("an oversized or non-image body is refused", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/html")) return new Response("<p>hi</p>", { status: 200, headers: { "content-type": "text/html" } });
      // No content-length: the cap has to hold while streaming.
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(500_000));
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    assert.equal(await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/html"), null);
    assert.equal(await fetchInlineImageBytes("tok", "https://lh3.googleusercontent.com/huge"), null);
  });
});
