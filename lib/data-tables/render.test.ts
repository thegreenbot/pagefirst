import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderDataTableHtml } from "./render";

describe("data table render", () => {
  test("emits a semantic table and escapes cells", () => {
    const html = renderDataTableHtml({
      caption: "Prices",
      headerRow: true,
      rows: [
        ["Item", "Link"],
        ["<script>", "https://example.com"],
        ["javascript:alert(1)", "ok"],
      ],
      truncated: true,
      sourceRows: 80,
      sourceCols: 14,
      truncationMessage: "Showing the first 50 rows × 12 columns.",
    });
    assert.match(html, /<table>/);
    assert.match(html, /<caption>Prices<\/caption>/);
    assert.match(html, /<th scope="col">Item<\/th>/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /<a href="https:\/\/example.com">/);
    assert.doesNotMatch(html, /href="javascript:/);
    assert.match(html, /javascript:alert\(1\)/);
    assert.match(html, /pf-data-table-scroll/);
    assert.match(html, /Showing the first 50/);
  });
});
