import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aboutFixture } from "@/lib/page/fixture";
import { renderPage } from "./engine";
import { bundledThemes } from "./registry";

/** The page body without the editor's own markers, so edit and publish output can be compared (#411). */
function bodyOf(html: string): string {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  return body
    .replace(/\sdata-pf-id="[^"]*"/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

describe("editor and published render parity (#411)", () => {
  for (const theme of bundledThemes()) {
    test(`${theme.manifest.name}: edit mode renders the same body as publish mode`, () => {
      const page = aboutFixture();
      const edit = renderPage(page, theme, { mode: "edit" });
      const publish = renderPage(page, theme, { mode: "publish" });
      assert.equal(bodyOf(edit.html), bodyOf(publish.html));
    });
  }
});
