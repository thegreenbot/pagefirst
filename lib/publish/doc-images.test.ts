import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cacheMedia, readMedia } from "@/lib/media";
import type { DocsDocument, Page } from "@/lib/page/types";
import { renderPageHtml } from "@/lib/page/render";
import { aboutFixture } from "@/lib/page/fixture";
import { isMediaId } from "@/lib/page/types";
import { planImages } from "./images";
import { googleMediaReader } from "@/lib/google/content-provider";
import { contentImageReader } from "./doc-images";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#3a6" } }).png().toBuffer().then((b) => new Uint8Array(b));

function pageWith(id: string): Page {
  const page = aboutFixture();
  page.sections[0].children.push({ kind: "prose", id: "n-img", tag: "img", image: { driveFileId: id, alt: "Doc" } });
  return page;
}

describe("Doc-embedded image resolve (#245)", () => {
  test("media store wins; otherwise contentUri bytes plan the same hash paths", async () => {
    const bytes = await png(800, 400);
    const twin = `m_doc${Math.random().toString(36).slice(2, 6)}`;
    await cacheMedia(twin, bytes, "image/png");

    const inlineId = "kix.testimage01";
    const uri = "https://lh3.googleusercontent.com/content-uri";
    const doc: DocsDocument = {
      inlineObjects: {
        [inlineId]: {
          inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri: uri } } },
        },
      },
    };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), uri);
      return new Response(bytes, { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;

    const fromDoc = await planImages(
      pageWith(inlineId),
      contentImageReader({ readSource: googleMediaReader("tok", async () => doc) }),
    );
    const fromStore = await planImages(pageWith(twin), async (id) => readMedia(id));

    assert.equal(fromDoc.warnings.filter((w) => w.includes(inlineId)).length, 0);
    assert.equal(fromDoc.planned[0]?.hash, fromStore.planned[0]?.hash);
    assert.deepEqual(fromDoc.planned[0]?.paths, fromStore.planned[0]?.paths);
    assert.ok(await readMedia(inlineId), "Doc bytes are cached under the inline id");

    const { html, warnings } = renderPageHtml(pageWith(inlineId), "publish", undefined, fromDoc.images);
    assert.ok(html.includes('<source type="image/avif" srcset="/assets/img/'));
    assert.ok(!warnings.some((w) => /could not be prepared/.test(w)));
  });

  test("a missing contentUri still warns", async () => {
    const plan = await planImages(
      pageWith("kix.missing"),
      contentImageReader({ readSource: googleMediaReader("tok", async () => ({}) as DocsDocument) }),
    );
    assert.match(plan.warnings.join("\n"), /kix\.missing was not found/);
  });
});

describe("isMediaId", () => {
  test("accepts uploads and Docs kix ids", () => {
    assert.equal(isMediaId("m_abcdefgh"), true);
    assert.equal(isMediaId("sample-studio"), true);
    assert.equal(isMediaId("kix.abc_12-3"), true);
    assert.equal(isMediaId("kix."), false);
    assert.equal(isMediaId("../etc"), false);
  });
});
