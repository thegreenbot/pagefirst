import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutFixture } from "./fixture";
import { canMoveIntoCell, cellAt, cellCoord, cellDropLabel, insertProseIntoCell, locateNode, takeNode } from "./cell";
import type { Block, Prose } from "./types";

test("locateNode finds top-level nodes and cell children", () => {
  const page = aboutFixture();
  const heading = page.sections[0]!.children[0]!;
  assert.equal(locateNode(page, heading.id).kind, "section");
  const columns = page.sections[2]!.children[0] as Block;
  const left = columns.rows[0]![0]!.children[0]!;
  const place = locateNode(page, left.id);
  assert.equal(place.kind, "cell");
  if (place.kind === "cell") {
    assert.equal(place.block.id, columns.id);
    assert.equal(place.row, 0);
    assert.equal(place.col, 0);
    assert.equal(place.index, 0);
  }
});

test("insertProseIntoCell and takeNode round-trip a paragraph", () => {
  const page = aboutFixture();
  const columns = page.sections[2]!.children[0] as Block;
  const node: Prose = { kind: "prose", id: "n_new", tag: "p", text: "Into the cell" };
  insertProseIntoCell(page, columns.id, 0, 1, 0, node);
  assert.equal(cellAt(page, columns.id, 0, 1).children[0]!.id, "n_new");
  const taken = takeNode(page, "n_new");
  assert.equal(taken.id, "n_new");
  assert.equal(cellAt(page, columns.id, 0, 1).children.some((child) => child.id === "n_new"), false);
});

test("canMoveIntoCell allows prose and refuses blocks, missing cells and self", () => {
  const page = aboutFixture();
  const heading = page.sections[0]!.children[0]!;
  const columns = page.sections[2]!.children[0] as Block;
  assert.equal(canMoveIntoCell(page, heading.id, columns.id, 0, 0), true);
  assert.equal(canMoveIntoCell(page, columns.id, columns.id, 0, 0), false);
  assert.equal(canMoveIntoCell(page, heading.id, columns.id, 9, 0), false);
  assert.equal(canMoveIntoCell(page, "missing", columns.id, 0, 0), false);
});

test("cellCoord and cellDropLabel follow source order", () => {
  const page = aboutFixture();
  const hero = page.sections[1]!.children[0] as Block;
  const columns = page.sections[2]!.children[0] as Block;
  assert.deepEqual(cellCoord(hero, 0), { row: 0, col: 0 });
  assert.deepEqual(cellCoord(hero, 1), { row: 1, col: 0 });
  assert.equal(cellDropLabel(columns, 0), "Drop into Column 1");
  assert.equal(cellDropLabel(columns, 1), "Drop into Column 2");
  assert.equal(cellDropLabel(hero, 1), "Drop into Hero 2");
  const cards: Block = { kind: "block", id: "c", name: "cards", options: [], rows: [[{ id: "a", children: [] }, { id: "b", children: [] }]] };
  assert.equal(cellDropLabel(cards, 1), "Drop into Card 2");
});
