import { buildAdoptRequests, buildCommitRequests } from "@/lib/google/commit";
import { fillBlockTable, findInsertedTable, insertBlockTable, insertProseRequests } from "@/lib/google/insert";
import type { DocsDocument, Op, Prose } from "@/lib/page/types";

/** The slice of the Google client a live commit needs. */
export type DocsWriter = {
  fetchDocument(token: string, fileId: string): Promise<DocsDocument>;
  batchUpdate(token: string, fileId: string, requests: object[]): Promise<unknown>;
};

const SUPPORTED = new Set<string>(["replaceText", "setMetadata", "insertProse", "insertBlock"]);

function isList(tag: Prose["tag"]): boolean {
  return tag === "ul" || tag === "ol";
}

/**
 * Edits to a node inserted earlier in the same commit (typing into a new
 * paragraph, restyling it) are folded into the insert, so the Doc is written
 * once with the node's final content instead of insert-then-edit.
 */
export function foldInserts(ops: Op[]): Op[] {
  const fresh = new Map<string, Prose>();
  const blocks = new Map<string, { options: string[] }>();
  const out: Op[] = [];
  for (const op of ops) {
    if (op.op === "insertProse") {
      const copy = { ...op, node: structuredClone(op.node) };
      fresh.set(copy.node.id, copy.node);
      out.push(copy);
      continue;
    }
    if (op.op === "insertBlock") {
      const copy = { ...op, block: structuredClone(op.block) };
      blocks.set(copy.block.id, copy.block);
      for (const row of copy.block.rows) for (const cell of row) for (const child of cell.children) fresh.set(child.id, child);
      out.push(copy);
      continue;
    }
    if (op.op === "replaceText" && fresh.has(op.nodeId)) {
      const node = fresh.get(op.nodeId)!;
      if (isList(node.tag)) node.items = op.text === "" ? [] : op.text.split("\n");
      else node.text = op.text;
      continue;
    }
    if (op.op === "setTag" && fresh.has(op.nodeId)) {
      const node = fresh.get(op.nodeId)!;
      if (isList(node.tag) && !isList(op.tag) && !node.text) node.text = (node.items ?? []).join("\n");
      node.tag = op.tag;
      continue;
    }
    if (op.op === "setBlockOptions" && blocks.has(op.nodeId)) {
      blocks.get(op.nodeId)!.options = [...op.options];
      continue;
    }
    out.push(op);
  }
  return out;
}

/** Runs of text edits go in one batch; each insert is its own, since it moves every index after it. */
function steps(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  for (const op of ops) {
    const structural = op.op === "insertProse" || op.op === "insertBlock";
    const last = out[out.length - 1];
    if (!structural && last && last[0].op !== "insertProse" && last[0].op !== "insertBlock") last.push(op);
    else out.push([op]);
  }
  return out;
}

/**
 * Writes ops to a Doc. Content typed in Docs has no named range yet, so a step that
 * cannot find one adopts the Doc first and tries again.
 */
export async function commitOpsLive(google: DocsWriter, token: string, fileId: string, start: DocsDocument, ops: Op[]): Promise<void> {
  // Refuse before the first write: a later step failing would leave the Doc half committed.
  for (const op of ops) {
    if (!SUPPORTED.has(op.op)) throw new Error(`Live commit does not support ${op.op}`);
    if (op.op === "setMetadata" && op.value === "") throw new Error("Live commit cannot delete metadata keys");
  }
  const folded = foldInserts(ops);
  for (const op of folded) {
    const nodes = op.op === "insertProse" ? [op.node] : op.op === "insertBlock" ? op.block.rows.flat().flatMap((cell) => cell.children) : [];
    if (nodes.some((node) => node.tag === "img")) throw new Error("Live commit does not support inserting images");
  }
  let doc = start;
  let fresh = true;
  for (const step of steps(folded)) {
    if (!fresh) doc = await google.fetchDocument(token, fileId);
    fresh = false;
    const build = <T>(make: (d: DocsDocument) => T): T => make(doc);
    const attempt = async <T>(make: (d: DocsDocument) => T): Promise<T> => {
      try {
        return build(make);
      } catch (err) {
        if (!(err instanceof Error) || !err.message.includes("Missing named range")) throw err;
        const adopt = buildAdoptRequests(doc).requests;
        if (adopt.length === 0) throw err;
        await google.batchUpdate(token, fileId, adopt);
        doc = await google.fetchDocument(token, fileId);
        return make(doc);
      }
    };
    const op = step[0];
    if (op.op === "insertProse") {
      const requests = await attempt((d) => insertProseRequests(d, op));
      await google.batchUpdate(token, fileId, requests);
    } else if (op.op === "insertBlock") {
      const table = await attempt((d) => insertBlockTable(d, op));
      await google.batchUpdate(token, fileId, table.requests);
      const made = await google.fetchDocument(token, fileId);
      await google.batchUpdate(token, fileId, fillBlockTable(findInsertedTable(made, table.from), op.block));
    } else {
      const requests = await attempt((d) => buildCommitRequests(d, step).requests);
      if (requests.length > 0) await google.batchUpdate(token, fileId, requests);
    }
  }
}
