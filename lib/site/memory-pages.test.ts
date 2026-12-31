import assert from "node:assert/strict";
import { test } from "node:test";
import { listMemorySitePages, recordMemorySitePage, removeMemorySitePage, resetMemorySitePages } from "./memory-pages";

test("memory site pages record a public publish and drop it on unpublish", () => {
  resetMemorySitePages();
  recordMemorySitePage("site_dev_mock", { fileId: "seed-empty", path: "seed-empty", revisionId: "r1" });
  assert.deepEqual(
    listMemorySitePages("site_dev_mock").map((row) => row.fileId),
    ["seed-empty"],
  );
  assert.equal(removeMemorySitePage("site_dev_mock", "seed-empty"), true);
  assert.equal(removeMemorySitePage("site_dev_mock", "seed-empty"), false);
  assert.deepEqual(listMemorySitePages("site_dev_mock"), []);
});
