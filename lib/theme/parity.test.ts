import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aboutFixture } from "@/lib/page/fixture";
import { renderPage } from "./engine";
import { bundledThemes } from "./registry";

/** Drops every `<script>…</script>` span (edit mode adds the editor bridge). Test-only comparison, not sanitising. */
function withoutScripts(html: string): string {
  let out = "";
  let at = 0;
  const lower = html.toLowerCase();
  for (;;) {
    const open = lower.indexOf("<script", at);
    if (open < 0) return out + html.slice(at);
    out += html.slice(at, open);
    const close = lower.indexOf("</script>", open);
    if (close < 0) return out;
    at = close + "</script>".length;
  }
}

/** The page body without the editor's own markers, so edit and publish output can be compared (#411). */
function bodyOf(html: string): string {
  const start = html.indexOf("<body");
  const end = html.lastIndexOf("</body>");
  const body = start >= 0 && end > start ? html.slice(html.indexOf(">", start) + 1, end) : html;
  return withoutScripts(body).replace(/\sdata-pf-id="[^"]*"/g, "").replace(/\s+/g, " ").trim();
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
