import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_SECTION_ID } from "@/lib/page/parse";
import type { DocsDocument, DocsStructuralElement } from "@/lib/page/types";
import { contentUriOf, insertionIndex, resolveImageUri } from "./insert";

function para(startIndex: number, text: string): DocsStructuralElement {
  return {
    startIndex,
    endIndex: startIndex + text.length + 1,
    paragraph: { elements: [{ textRun: { content: `${text}\n` } }] },
  };
}

function named(id: string, start: number, end: number) {
  return { name: `pg/node/${id}`, namedRanges: [{ ranges: [{ startIndex: start, endIndex: end }] }] };
}

/** Opening section break and one empty paragraph — the usual blank Doc. */
function blankDoc(): DocsDocument {
  return { body: { content: [{ startIndex: 0, endIndex: 1 }, para(1, "")] } };
}

test("insertionIndex into an empty first section is the empty paragraph", () => {
  assert.equal(insertionIndex(blankDoc(), FIRST_SECTION_ID, 0), 1);
  assert.equal(insertionIndex(blankDoc(), FIRST_SECTION_ID, 99), 1);
  assert.equal(insertionIndex(blankDoc(), FIRST_SECTION_ID, -3), 1);
});

test("insertionIndex before, between and after children uses each child's named range", () => {
  const doc: DocsDocument = {
    body: {
      content: [{ startIndex: 0, endIndex: 1 }, para(1, "Title"), para(7, "Body"), para(12, "")],
    },
    namedRanges: {
      "pg/node/h": named("h", 1, 7),
      "pg/node/p": named("p", 7, 12),
    },
  };
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 0), 1);
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 1), 7);
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 2), 12);
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 50), 12);
});

test("insertionIndex before a table is the table's start, and past it is the table's end", () => {
  const doc: DocsDocument = {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "Title"),
        {
          startIndex: 7,
          endIndex: 30,
          table: { rows: [{ tableCells: [{ content: [para(9, "hero")] }] }] },
        },
        para(30, ""),
      ],
    },
    namedRanges: {
      "pg/node/h": named("h", 1, 7),
      "pg/node/t": named("t", 7, 30),
    },
  };
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 1), 7);
  assert.equal(insertionIndex(doc, FIRST_SECTION_ID, 2), 30);
});

test("insertionIndex in an empty later section skips the break and section-metadata tables", () => {
  const doc: DocsDocument = {
    body: {
      content: [
        { startIndex: 0, endIndex: 1 },
        para(1, "A"),
        para(3, "---"),
        {
          startIndex: 7,
          endIndex: 20,
          table: {
            rows: [
              {
                tableCells: [
                  { content: [para(8, "Section metadata")] },
                  { content: [para(26, "k")] },
                  { content: [para(28, "v")] },
                ],
              },
            ],
          },
        },
        para(40, ""),
      ],
    },
    namedRanges: {
      "pg/section/s2": { name: "pg/section/s2", namedRanges: [{ ranges: [{ startIndex: 3, endIndex: 7 }] }] },
    },
  };
  // After the break and the section-metadata table: the empty paragraph at 40.
  assert.equal(insertionIndex(doc, "s2", 0), 40);
});

test("insertionIndex past the last child of a later section is that child's end", () => {
  const doc: DocsDocument = {
    body: {
      content: [{ startIndex: 0, endIndex: 1 }, para(1, "A"), para(3, "---"), para(7, "B"), para(9, "")],
    },
    namedRanges: {
      "pg/section/s2": { name: "pg/section/s2", namedRanges: [{ ranges: [{ startIndex: 3, endIndex: 7 }] }] },
      "pg/node/b": named("b", 7, 9),
    },
  };
  assert.equal(insertionIndex(doc, "s2", 0), 7);
  assert.equal(insertionIndex(doc, "s2", 1), 9);
});

test("resolveImageUri prefers an explicit URI, then m_* media, then the Doc contentUri", () => {
  assert.equal(resolveImageUri(undefined, "kix.x", { imageUri: "https://example/img" }), "https://example/img");
  assert.equal(resolveImageUri("https://app/", "m_abcd1234"), "https://app/api/media/m_abcd1234");
  const doc: DocsDocument = {
    inlineObjects: {
      "kix.x": { inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri: "https://cdn/x" } } } },
    },
  };
  assert.equal(resolveImageUri(undefined, "kix.x", { doc }), "https://cdn/x");
  assert.equal(contentUriOf(doc, "kix.x"), "https://cdn/x");
  assert.throws(() => resolveImageUri("https://app", "kix.missing", { doc: {} }), /uploaded in Pagefirst/);
  assert.throws(() => resolveImageUri(undefined, "kix.missing"), /APP_URL is not set/);
});

test("resolveImageUri appends a signed query to uploaded media URLs only", () => {
  const mediaQuery = (id: string) => `?t=${id}`;
  assert.equal(
    resolveImageUri("https://app.example/", "m_abcd1234", { mediaQuery }),
    "https://app.example/api/media/m_abcd1234?t=m_abcd1234",
  );
  assert.equal(resolveImageUri("https://app.example", "m_abcd1234"), "https://app.example/api/media/m_abcd1234");
});
