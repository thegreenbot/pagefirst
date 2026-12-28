import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { editorHref, isSiteId } from "./ids";

describe("site ids and editor links (#440)", () => {
  test("accepts the site id format used by requireSite", () => {
    assert.equal(isSiteId("site_pagefirst"), true);
    assert.equal(isSiteId("site-alice"), true);
    assert.equal(isSiteId("../etc"), false);
    assert.equal(isSiteId(""), false);
    assert.equal(isSiteId("sample"), false);
  });

  test("editorHref keeps siteId on the query string", () => {
    assert.equal(editorHref("docPersonal1", "site_personal"), "/edit/docPersonal1?siteId=site_personal");
    assert.equal(editorHref("docPersonal1", "site_personal", { settings: "site" }), "/edit/docPersonal1?siteId=site_personal&settings=site");
    assert.equal(editorHref("about"), "/edit/about");
    assert.equal(editorHref("page_notes", "sample"), "/edit/page_notes");
  });
});
