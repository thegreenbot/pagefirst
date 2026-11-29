import assert from "node:assert/strict";
import test from "node:test";
import { buildCommitRequests } from "@/lib/google/commit";
import { applyOps } from "@/lib/page/ops";
import { aboutFixture } from "@/lib/page/fixture";
import { parseDocument } from "@/lib/page/parse";
import { parseFromPreview } from "@/lib/editor/preview-document";
import { escapeHtml } from "@/lib/theme/engine";
import { marksToHtml, normalizeMarks, safeHref } from "./marks";
import { validateCommitRequest } from "./validate";
import type { DocsDocument, Op } from "./types";

test("normalizeMarks clamps, drops empties and unsafe links, and merges touching marks", () => {
  const marks = normalizeMarks("hello world", [
    { type: "bold", start: 0, end: 3 },
    { type: "bold", start: 3, end: 5 },
    { type: "italic", start: 4, end: 99 },
    { type: "bold", start: 7, end: 7 },
    { type: "link", start: 0, end: 2, href: "javascript:alert(1)" },
    { type: "link", start: 6, end: 11, href: "https://example.com/" },
  ]);
  assert.deepEqual(marks, [
    { type: "bold", start: 0, end: 5 },
    { type: "italic", start: 4, end: 11 },
    { type: "link", start: 6, end: 11, href: "https://example.com/" },
  ]);
});

test("safeHref allows web, mail and relative links only", () => {
  for (const ok of ["https://a.example", "http://a.example/x?y=1", "mailto:a@b.c", "/about", "#top"]) assert.equal(safeHref(ok), true, ok);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "https://a b", ""]) assert.equal(safeHref(bad), false, bad);
});

test("marksToHtml nests marks and escapes text and hrefs", () => {
  const html = marksToHtml("a <b> c", [
    { type: "bold", start: 0, end: 5 },
    { type: "italic", start: 2, end: 7 },
    { type: "link", start: 4, end: 7, href: "https://x.example/?a=1&b=2" },
  ], escapeHtml);
  assert.equal(
    html,
    '<strong>a </strong><strong><em>&lt;b</em></strong><a href="https://x.example/?a=1&amp;b=2"><strong><em>&gt;</em></strong><em> c</em></a>',
  );
  assert.equal(marksToHtml("x", [], escapeHtml), "x");
});

test("a Doc's bold, italic and link runs become marks", () => {
  const doc: DocsDocument = {
    title: "T",
    body: {
      content: [
        {
          startIndex: 1,
          endIndex: 15,
          paragraph: {
            elements: [
              { textRun: { content: "Hi " } },
              { textRun: { content: "bold", textStyle: { bold: true } } },
              { textRun: { content: " link", textStyle: { link: { url: "https://x.example" } } } },
              { textRun: { content: "\n" } },
            ],
          },
        },
      ],
    },
  };
  const prose = parseDocument(doc).sections[0]!.children[0]!;
  assert.equal(prose.kind, "prose");
  if (prose.kind !== "prose") return;
  assert.equal(prose.text, "Hi bold link");
  assert.deepEqual(prose.marks, [
    { type: "bold", start: 3, end: 7 },
    { type: "link", start: 7, end: 12, href: "https://x.example" },
  ]);
});

test("replaceText applies marks; omitted marks survive only an unchanged text", () => {
  const page = aboutFixture();
  const node = page.sections[0]!.children.find((child) => child.kind === "prose" && child.tag === "p");
  assert.ok(node && node.kind === "prose");
  const id = node.id;
  const text = node.text ?? "";
  const marked = applyOps(page, [{ op: "replaceText", nodeId: id, text, marks: [{ type: "bold", start: 0, end: 2 }] }]);
  const find = (p: typeof page) => p.sections.flatMap((s) => s.children).find((c) => c.id === id);
  const same = applyOps(marked, [{ op: "replaceText", nodeId: id, text }]);
  assert.deepEqual((find(same) as { marks?: unknown }).marks, [{ type: "bold", start: 0, end: 2 }]);
  const changed = applyOps(marked, [{ op: "replaceText", nodeId: id, text: `${text}!` }]);
  assert.equal((find(changed) as { marks?: unknown }).marks, undefined);
  const cleared = applyOps(marked, [{ op: "replaceText", nodeId: id, text, marks: [] }]);
  assert.equal((find(cleared) as { marks?: unknown }).marks, undefined);
});

test("commit writes marks as text styles over the new text", () => {
  const doc: DocsDocument = {
    title: "Hello",
    body: { content: [{ startIndex: 1, endIndex: 7, paragraph: { elements: [{ textRun: { content: "Hello\n" } }] } }] },
    namedRanges: { "pg/node/abc": { name: "pg/node/abc", namedRanges: [{ ranges: [{ startIndex: 1, endIndex: 6 }] }] } },
  };
  const ops: Op[] = [{ op: "replaceText", nodeId: "abc", text: "Hi there", marks: [{ type: "bold", start: 0, end: 2 }, { type: "link", start: 3, end: 8, href: "https://x.example" }] }];
  const { requests } = buildCommitRequests(doc, ops);
  const styles = requests.filter((r) => "updateTextStyle" in r);
  assert.deepEqual(styles, [
    { updateTextStyle: { range: { startIndex: 1, endIndex: 9 }, textStyle: { bold: false, italic: false }, fields: "bold,italic,link" } },
    { updateTextStyle: { range: { startIndex: 1, endIndex: 3 }, textStyle: { bold: true }, fields: "bold" } },
    { updateTextStyle: { range: { startIndex: 4, endIndex: 9 }, textStyle: { link: { url: "https://x.example" } }, fields: "link" } },
  ]);
  const without = buildCommitRequests(doc, [{ op: "replaceText", nodeId: "abc", text: "Hi" }]).requests;
  assert.equal(without.some((r) => "updateTextStyle" in r), false);
});

test("validation accepts marks and rejects unsafe links", () => {
  const body = (marks: unknown) => ({ baseRevisionId: "r1", ops: [{ op: "replaceText", nodeId: "n_1", text: "hello", marks }] });
  assert.equal(validateCommitRequest(body([{ type: "bold", start: 0, end: 2 }])).ok, true);
  assert.equal(validateCommitRequest(body([{ type: "link", start: 0, end: 2, href: "javascript:x" }])).ok, false);
  assert.equal(validateCommitRequest(body([{ type: "bold", start: 2, end: 2 }])).ok, false);
  assert.equal(validateCommitRequest(body([{ type: "bold", start: 0, end: 1, href: "https://x.example" }])).ok, false);
});

test("the preview's marks are sanitized", () => {
  const msg = parseFromPreview({
    pf: 1,
    type: "text",
    id: "n",
    text: "hello",
    marks: [{ type: "bold", start: 0, end: 2 }, { type: "link", start: 0, end: 5, href: "javascript:x" }, "x", { type: "weird", start: 0, end: 1 }],
  });
  assert.deepEqual(msg, { pf: 1, type: "text", id: "n", text: "hello", marks: [{ type: "bold", start: 0, end: 2 }] });
});
