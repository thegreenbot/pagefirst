import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ComponentHints } from "@/components/editor/component-hints";
import type { ComponentHierarchy } from "./component-select";
import type { NodeRect } from "./insertion-slots";

const nestedText: ComponentHierarchy = {
  target: { id: "p_left", label: "Text", role: "atom" },
  organism: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
};

const organismColumns: ComponentHierarchy = {
  target: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
  organism: null,
};

const rect: NodeRect = { id: "p_left", top: 100, bottom: 130, left: 20, right: 220 };
const blockRect: NodeRect = { id: "blk_cols", top: 96, bottom: 220, left: 16, right: 420 };

test("hovering an atomic component inside a wrapping organism offers both organism and atom buttons", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentHints, {
      selected: null,
      selectedRect: null,
      hovered: nestedText,
      hoveredRect: rect,
      previewHoverId: null,
      onSelect: () => undefined,
      onPreviewHover: () => undefined,
    }),
  );
  assert.match(html, /data-testid="hover-hint"/);
  assert.match(html, /aria-label="Select Columns"/);
  assert.match(html, /aria-label="Select Text"/);
  assert.doesNotMatch(html, /data-testid="selection-hint"/);
});

test("selecting a nested atomic component shows a breadcrumb to switch to its wrapping organism", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentHints, {
      selected: nestedText,
      selectedRect: rect,
      hovered: nestedText,
      hoveredRect: rect,
      previewHoverId: null,
      onSelect: () => undefined,
      onPreviewHover: () => undefined,
    }),
  );
  assert.match(html, /data-testid="selection-hint"/);
  assert.match(html, /aria-label="Select Columns"/);
  assert.match(html, /aria-current="true"[^>]*>Text</);
  // Hovering the already-selected element does not render a duplicate hover pill.
  assert.doesNotMatch(html, /data-testid="hover-hint"/);
});

test("hovering an inner atom while its wrapping organism is selected shows only the atom hover hint without colliding", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentHints, {
      selected: organismColumns,
      selectedRect: blockRect,
      hovered: nestedText,
      hoveredRect: rect,
      previewHoverId: null,
      onSelect: () => undefined,
      onPreviewHover: () => undefined,
    }),
  );
  assert.match(html, /data-testid="selection-hint"/);
  assert.match(html, /data-testid="hover-hint"/);
  assert.match(html, /aria-label="Select Text"/);
  // Columns is already selected, so the hover hint does not repeat Select Columns.
  assert.doesNotMatch(html, /aria-label="Select Columns"/);
});

test("selected image places the selection hierarchy pill below to clear ImageControls", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentHints, {
      selected: {
        target: { id: "img_1", label: "Image", role: "atom" },
        organism: { id: "blk_cols", label: "Columns", role: "organism", blockName: "columns" },
      },
      selectedRect: { id: "img_1", top: 100, bottom: 260, left: 20, right: 220 },
      selectedIsImage: true,
      hovered: null,
      hoveredRect: null,
      previewHoverId: null,
      onSelect: () => undefined,
      onPreviewHover: () => undefined,
    }),
  );
  assert.match(html, /top:266px/);
});
