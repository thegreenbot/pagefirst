import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Page } from "@/lib/page/types";
import { highlightIdsFor, hintPillPosition, organismGlyph, pillsCollide, resolveComponentHierarchy } from "./component-select";

const samplePage: Page = {
  fileId: "f1",
  revisionId: "r1",
  path: "about",
  metadata: {},
  sections: [
    {
      id: "sec_1",
      style: [],
      children: [
        { kind: "prose", id: "h_1", tag: "h1", text: "Hello" },
        {
          kind: "block",
          id: "blk_cols",
          name: "columns",
          options: ["contained"],
          rows: [
            [
              {
                id: "c_1",
                children: [
                  { kind: "prose", id: "p_left", tag: "p", text: "Left" },
                  { kind: "prose", id: "img_1", tag: "img", image: { driveFileId: "m_1", alt: "Photo" } },
                ],
              },
              {
                id: "c_2",
                children: [{ kind: "prose", id: "p_right", tag: "p", text: "Right" }],
              },
            ],
          ],
        },
        {
          kind: "block",
          id: "blk_hero",
          name: "hero",
          options: [],
          rows: [[{ id: "c_hero", children: [{ kind: "prose", id: "h_hero", tag: "h2", text: "Hero title" }] }]],
        },
      ],
    },
  ],
};

describe("resolveComponentHierarchy", () => {
  test("resolves a nested atomic component with its wrapping organism", () => {
    assert.deepEqual(resolveComponentHierarchy(samplePage, "p_left"), {
      target: { id: "p_left", label: "Text", role: "atom" },
      organism: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
    });
    assert.deepEqual(resolveComponentHierarchy(samplePage, "img_1"), {
      target: { id: "img_1", label: "Image", role: "atom" },
      organism: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
    });
    assert.deepEqual(resolveComponentHierarchy(samplePage, "h_hero"), {
      target: { id: "h_hero", label: "Heading", role: "atom" },
      organism: { id: "blk_hero", label: "Hero", role: "organism", blockName: "hero" },
    });
  });

  test("resolves a wrapping organism with no parent organism", () => {
    assert.deepEqual(resolveComponentHierarchy(samplePage, "blk_cols"), {
      target: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
      organism: null,
    });
  });

  test("resolves a standalone atomic component with no wrapping organism", () => {
    assert.deepEqual(resolveComponentHierarchy(samplePage, "h_1"), {
      target: { id: "h_1", label: "Heading", role: "atom" },
      organism: null,
    });
  });

  test("returns null for sections, null, or unknown ids", () => {
    assert.equal(resolveComponentHierarchy(samplePage, "sec_1"), null);
    assert.equal(resolveComponentHierarchy(samplePage, null), null);
    assert.equal(resolveComponentHierarchy(samplePage, "missing"), null);
  });
});

describe("highlightIdsFor", () => {
  test("highlights the atomic component and softens its wrapping organism by default", () => {
    const hierarchy = resolveComponentHierarchy(samplePage, "p_left");
    assert.deepEqual(highlightIdsFor(hierarchy, null), {
      primaryId: "p_left",
      containerId: "blk_cols",
    });
  });

  test("shifts primary highlight to the wrapping organism when hovering the organism pill", () => {
    const hierarchy = resolveComponentHierarchy(samplePage, "p_left");
    assert.deepEqual(highlightIdsFor(hierarchy, "blk_cols"), {
      primaryId: "blk_cols",
      containerId: null,
    });
  });

  test("returns nulls when hierarchy is null", () => {
    assert.deepEqual(highlightIdsFor(null, null), { primaryId: null, containerId: null });
  });
});

describe("hintPillPosition", () => {
  test("places the pill above the component when there is room", () => {
    assert.deepEqual(hintPillPosition({ top: 100, bottom: 140, left: 24, right: 320 }), {
      top: 68,
      left: 24,
      placement: "above",
    });
  });

  test("flips below when near the top edge or when preferBelow is set", () => {
    assert.deepEqual(hintPillPosition({ top: 10, bottom: 50, left: 0, right: 320 }), {
      top: 54,
      left: 4,
      placement: "below",
    });
    assert.deepEqual(hintPillPosition({ top: 100, bottom: 200, left: 20, right: 320 }, { preferBelow: true }), {
      top: 204,
      left: 20,
      placement: "below",
    });
  });

  test("detects overlapping pills and maps organism glyphs", () => {
    assert.equal(pillsCollide({ top: 68, left: 24 }, { top: 72, left: 30 }), true);
    assert.equal(pillsCollide({ top: 68, left: 24 }, { top: 140, left: 24 }), false);
    assert.equal(organismGlyph("columns"), "◫");
    assert.equal(organismGlyph("cards"), "☰");
    assert.equal(organismGlyph("hero"), "▭");
    assert.equal(organismGlyph("data-table"), "▦");
    assert.equal(organismGlyph("custom"), "▢");
  });
});
