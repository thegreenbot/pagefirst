import type { Op } from "@/lib/page/types";

/**
 * Appends an op to the editor's uncommitted queue, coalescing edits that target
 * the same unit so commits stay minimal and undo groups stay sensible.
 */
export function coalescePending(pending: Op[], op: Op, merge = false): { pending: Op[]; merged: boolean } {
  const last = pending[pending.length - 1];
  // Dragging a column divider sends an edit per step; the drag is one pending op and one undo step.
  if (merge && op.op === "setBlockOptions" && last?.op === "setBlockOptions" && last.nodeId === op.nodeId) {
    return { pending: [...pending.slice(0, -1), op], merged: true };
  }
  if (op.op === "replaceText" && last?.op === "replaceText" && last.nodeId === op.nodeId) {
    return { pending: [...pending.slice(0, -1), op], merged: true };
  }
  if (op.op === "setMetadata") {
    const key = op.key.trim().toLowerCase();
    const normalized: Op = { op: "setMetadata", key, value: op.value };
    const merged = merge && last?.op === "setMetadata" && last.key.trim().toLowerCase() === key;
    const withoutPrior = pending.filter((entry) => !(entry.op === "setMetadata" && entry.key.trim().toLowerCase() === key));
    return { pending: [...withoutPrior, normalized], merged };
  }
  return { pending: [...pending, op], merged: false };
}
