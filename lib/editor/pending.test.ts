import assert from "node:assert/strict";
import test from "node:test";
import { coalescePending } from "./pending";
import type { Op } from "@/lib/page/types";

test("coalescePending merges consecutive replaceText and merged setBlockOptions", () => {
  const r1: Op = { op: "replaceText", nodeId: "a", text: "h" };
  const r2: Op = { op: "replaceText", nodeId: "a", text: "hi" };
  assert.deepEqual(coalescePending([r1], r2), { pending: [r2], merged: true });

  const b1: Op = { op: "setBlockOptions", nodeId: "blk", options: ["cols-50-50"] };
  const b2: Op = { op: "setBlockOptions", nodeId: "blk", options: ["cols-60-40"] };
  assert.deepEqual(coalescePending([b1], b2, true), { pending: [b2], merged: true });
  assert.deepEqual(coalescePending([b1], b2, false), { pending: [b1, b2], merged: false });
});

test("coalescePending deduplicates setMetadata case-insensitively and sets merged only for consecutive merged edits", () => {
  const m1: Op = { op: "setMetadata", key: "Title", value: "First" };
  const first = coalescePending([], m1, true);
  assert.deepEqual(first, { pending: [{ op: "setMetadata", key: "title", value: "First" }], merged: false });

  const m2: Op = { op: "setMetadata", key: "title", value: "Second" };
  assert.deepEqual(coalescePending(first.pending, m2, true), {
    pending: [{ op: "setMetadata", key: "title", value: "Second" }],
    merged: true,
  });
  assert.deepEqual(coalescePending(first.pending, m2, false), {
    pending: [{ op: "setMetadata", key: "title", value: "Second" }],
    merged: false,
  });

  const textOp: Op = { op: "replaceText", nodeId: "n1", text: "Body" };
  const m3: Op = { op: "setMetadata", key: " TITLE ", value: "Third" };
  assert.deepEqual(coalescePending([...first.pending, textOp], m3, true), {
    pending: [textOp, { op: "setMetadata", key: "title", value: "Third" }],
    merged: false,
  });

  const clearOp: Op = { op: "setMetadata", key: "description", value: "" };
  const setOp: Op = { op: "setMetadata", key: "Description", value: "Summary" };
  const afterClear = coalescePending([textOp], clearOp, true);
  const afterSet = coalescePending(afterClear.pending, setOp, true);
  assert.deepEqual(afterSet, {
    pending: [textOp, { op: "setMetadata", key: "description", value: "Summary" }],
    merged: true,
  });
});
