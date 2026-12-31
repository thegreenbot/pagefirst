import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  firstHeadingText,
  MAX_PATH_SEGMENTS,
  MAX_SEGMENT_LENGTH,
  normalizeSlug,
  resolvePagePath,
  slugify,
  slugSegment,
} from "./slug";

describe("lib/content/slug", () => {
  test("slugSegment normalizes punctuation, trims hyphens, and caps segment length", () => {
    assert.equal(slugSegment("  Hello, World!  "), "hello-world");
    assert.equal(slugSegment("***"), "");
    const long = "a".repeat(MAX_SEGMENT_LENGTH + 20);
    assert.equal(slugSegment(long).length, MAX_SEGMENT_LENGTH);
    const hyphenEdge = `${"a".repeat(MAX_SEGMENT_LENGTH - 1)}!b`;
    assert.equal(slugSegment(hyphenEdge), "a".repeat(MAX_SEGMENT_LENGTH - 1));
  });

  test("slugify falls back to page when nothing slugifiable remains", () => {
    assert.equal(slugify("About Us"), "about-us");
    assert.equal(slugify("***"), "page");
    assert.equal(slugify("   "), "page");
  });

  test("normalizeSlug handles root, index, nested paths, html suffix, invalid values, and caps", () => {
    assert.equal(normalizeSlug("/"), "index");
    assert.equal(normalizeSlug("///"), "index");
    assert.equal(normalizeSlug("index"), "index");
    assert.equal(normalizeSlug("/INDEX/"), "index");
    assert.equal(normalizeSlug("/.html"), "index");
    assert.equal(normalizeSlug("/about/"), "about");
    assert.equal(normalizeSlug("About Us"), "about-us");
    assert.equal(normalizeSlug("blog/my-post"), "blog/my-post");
    assert.equal(normalizeSlug("about.html"), "about");
    assert.equal(normalizeSlug("../evil"), "evil");
    assert.equal(normalizeSlug("***"), null);
    assert.equal(normalizeSlug(""), null);
    assert.equal(normalizeSlug("   "), null);

    const tooMany = Array.from({ length: MAX_PATH_SEGMENTS + 5 }, (_, i) => `s${i}`).join("/");
    const normalized = normalizeSlug(tooMany);
    assert.equal(normalized?.split("/").length, MAX_PATH_SEGMENTS);
  });

  test("firstHeadingText picks the first non-empty top-level h1", () => {
    assert.equal(
      firstHeadingText([
        {
          children: [
            { kind: "prose", tag: "p", text: "Intro" },
            { kind: "prose", tag: "h1", text: "   " },
            { kind: "prose", tag: "h2", text: "Sub" },
          ],
        },
        {
          children: [
            { kind: "prose", tag: "h1", text: "  Main Heading  " },
            { kind: "prose", tag: "h1", text: "Second" },
          ],
        },
      ]),
      "Main Heading",
    );
    assert.equal(firstHeadingText([{ children: [{ kind: "prose", tag: "p", text: "No heading" }] }]), null);
  });

  test("resolvePagePath follows precedence: metadata.slug > metadata.title > h1 > docTitle > fallbackPath > index", () => {
    const sections = [{ children: [{ kind: "prose", tag: "h1", text: "Heading Title" }] }];
    assert.equal(
      resolvePagePath({ metadata: { slug: "/Custom/Path/", title: "Meta Title" }, sections, docTitle: "File Name" }),
      "custom/path",
    );
    assert.equal(
      resolvePagePath({ metadata: { slug: "/", title: "Meta Title" }, sections, docTitle: "File Name" }),
      "index",
    );
    assert.equal(
      resolvePagePath({ metadata: { slug: "***", title: "Meta Title" }, sections, docTitle: "File Name" }),
      "meta-title",
    );
    assert.equal(
      resolvePagePath({ metadata: { title: "Meta Title" }, sections, docTitle: "File Name" }),
      "meta-title",
    );
    assert.equal(
      resolvePagePath({ metadata: {}, sections, docTitle: "File Name" }),
      "heading-title",
    );
    assert.equal(
      resolvePagePath({ metadata: {}, sections: [], docTitle: "File Name" }),
      "file-name",
    );
    assert.equal(
      resolvePagePath({ metadata: {}, sections: [], docTitle: "***", fallbackPath: "Saved Path" }),
      "saved-path",
    );
    assert.equal(
      resolvePagePath({ metadata: {}, sections: [], docTitle: "***", fallbackPath: "***" }),
      "index",
    );
  });
});
