import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveLinkTarget } from "./link-target";

const pages = [
  { fileId: "home", path: "index" },
  { fileId: "about", path: "about" },
  { fileId: "intro", path: "docs/intro" },
];

describe("resolveLinkTarget (#412)", () => {
  test("finds in-site pages however the path is written", () => {
    for (const href of ["/about", "about", "./about", "/about/", "/about.html", "/about?x=1#top"]) {
      assert.deepEqual(resolveLinkTarget(href, pages), { kind: "page", fileId: "about" }, href);
    }
    assert.deepEqual(resolveLinkTarget("/", pages), { kind: "page", fileId: "home" });
    assert.deepEqual(resolveLinkTarget("/docs/intro", pages), { kind: "page", fileId: "intro" });
  });
  test("reports unknown in-site paths", () => {
    assert.deepEqual(resolveLinkTarget("/pricing", pages), { kind: "missing", path: "pricing" });
  });
  test("sends http(s) links to a new tab and ignores everything else", () => {
    assert.deepEqual(resolveLinkTarget("https://example.com/a", pages), { kind: "external", url: "https://example.com/a" });
    for (const href of ["#top", "", "mailto:a@b.c", "tel:1", "javascript:alert(1)", "//evil.example/x", "data:text/html,x"]) {
      assert.deepEqual(resolveLinkTarget(href, pages), { kind: "ignore" }, href);
    }
  });
});
