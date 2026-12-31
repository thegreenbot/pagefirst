import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InsertionLayer } from "@/components/editor/insertion-layer";
import type { InsertionSlot } from "./insertion-slots";

const slot: InsertionSlot = {
  key: "s1:1",
  sectionId: "s1",
  index: 1,
  y: 80,
  left: 10,
  right: 210,
  label: "Add between blocks 1 and 2 of section 1",
};

test("the insert plus keeps its screen-reader attributes and a large hit box", () => {
  const html = renderToStaticMarkup(
    createElement(InsertionLayer, { slots: [slot], nearKey: slot.key, onInsert: () => undefined }),
  );
  assert.match(html, /aria-label="Add between blocks 1 and 2 of section 1"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /h-10 w-10/);
  assert.match(html, /pointer-coarse:h-11/);
  assert.match(html, /pointer-coarse:w-11/);
  assert.doesNotMatch(html, /<button[^>]*rounded-full/);
  assert.match(html, /pointer-coarse:translate-x-2/);
  assert.match(html, /h-7 w-7/);
  assert.match(html, /pointer-coarse:h-8/);
  assert.match(html, /focus-visible:ring-2/);
  assert.match(html, /motion-safe:scale-105/);
  assert.match(html, /z-10/);
});

test("a hidden insert plus stays out of the way until it is near or focused", () => {
  const html = renderToStaticMarkup(
    createElement(InsertionLayer, { slots: [slot], nearKey: null, onInsert: () => undefined }),
  );
  assert.match(html, /opacity-0/);
  assert.match(html, /focus-within:opacity-100/);
  assert.match(html, /pointer-events-none/);
  assert.doesNotMatch(html, /pointer-coarse:pointer-events-auto/);
});

test("a Columns cell plus stays visible and keeps the large hit box", () => {
  const cellSlot: InsertionSlot = {
    key: "cols:0:0:1",
    sectionId: "s1",
    index: 1,
    y: 90,
    left: 10,
    right: 100,
    label: "Add at the end of column 1 of 2 of Columns block",
    cell: { blockId: "cols", row: 0, col: 0 },
  };
  const html = renderToStaticMarkup(
    createElement(InsertionLayer, { slots: [cellSlot], nearKey: null, onInsert: () => undefined }),
  );
  assert.match(html, /aria-label="Add at the end of column 1 of 2 of Columns block"/);
  assert.match(html, /h-10 w-10/);
  assert.match(html, /pointer-coarse:h-11/);
  assert.match(html, /opacity-100/);
  assert.doesNotMatch(html, /opacity-0/);
});

test("a non-primary Columns cell start plus stays quiet until hovered or focused", () => {
  const startSlot: InsertionSlot = {
    key: "cols:0:0:0",
    sectionId: "s1",
    index: 0,
    y: 50,
    left: 10,
    right: 100,
    label: "Add at the start of column 1 of 2 of Columns block",
    cell: { blockId: "cols", row: 0, col: 0, primary: false },
  };
  const html = renderToStaticMarkup(
    createElement(InsertionLayer, { slots: [startSlot], nearKey: null, onInsert: () => undefined }),
  );
  assert.match(html, /opacity-0/);
  assert.match(html, /focus-within:opacity-100/);
});

