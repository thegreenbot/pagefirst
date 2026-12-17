import { buildAdoptRequests, buildCommitRequests } from "@/lib/google/commit";
import { removeRequests, setBlockOptionsRequests, findNode, locateTopLevel, setTagRequests } from "@/lib/google/edit";
import {
  fillBlockTable,
  findInsertedTable,
  insertBlockTable,
  imageUri,
  insertProseRequests,
  insertSectionRequests,
  resolveImageUri,
} from "@/lib/google/insert";
import type { DocsDocument, Op, Prose } from "@/lib/page/types";

/** The slice of the Google client a live commit needs. */
export type DocsWriter = {
  fetchDocument(token: string, fileId: string): Promise<DocsDocument>;
  batchUpdate(token: string, fileId: string, requests: object[]): Promise<unknown>;
};

const SUPPORTED = new Set<string>([
  "replaceText",
  "setMetadata",
  "insertProse",
  "insertBlock",
  "insertSection",
  "removeNode",
  "setTag",
  "setBlockOptions",
  "moveNode",
  "setImage",
]);

const TEXT_OPS = new Set<string>(["replaceText", "setMetadata"]);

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
    if (op.op === "removeNode" && fresh.has(op.nodeId)) {
      // Inserted and removed in one commit: neither is written.
      const at = out.findIndex((prior) => (prior.op === "insertProse" && prior.node.id === op.nodeId) || (prior.op === "insertBlock" && prior.block.id === op.nodeId));
      if (at !== -1) {
        out.splice(at, 1);
        fresh.delete(op.nodeId);
        continue;
      }
    }
    if (op.op === "replaceText" && fresh.has(op.nodeId)) {
      const node = fresh.get(op.nodeId)!;
      if (isList(node.tag)) node.items = op.text === "" ? [] : op.text.split("\n");
      else {
        const marks = op.marks ?? ((node.text ?? "") === op.text ? node.marks : undefined);
        node.text = op.text;
        if (marks?.length) node.marks = marks;
        else delete node.marks;
      }
      continue;
    }
    if (op.op === "setTag" && fresh.has(op.nodeId)) {
      const node = fresh.get(op.nodeId)!;
      if (isList(node.tag) && !isList(op.tag) && !node.text) node.text = (node.items ?? []).join("\n");
      node.tag = op.tag;
      continue;
    }
    if (op.op === "setImage" && fresh.has(op.nodeId)) {
      const node = fresh.get(op.nodeId)!;
      node.tag = "img";
      node.image = { driveFileId: op.driveFileId, alt: op.alt };
      delete node.text;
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

/** Runs of text edits go in one batch; every other op is its own step, since it can move the indexes after it. */
function steps(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (TEXT_OPS.has(op.op) && last && TEXT_OPS.has(last[0].op)) last.push(op);
    else out.push([op]);
  }
  return out;
}

export type CommitLiveOptions = {
  mediaBase?: string;
  /** Signs the fetch URL of an uploaded image so Google can read it without a session (#353). */
  signMedia?: (mediaId: string) => string;
  /**
   * Wraps each image insert the way a temporary public Drive share will (#20).
   * Dev-mock supplies a simulation that never calls Google (#265).
   */
  withTempShare?: <T>(driveFileId: string, run: () => Promise<T>) => Promise<T>;
};

/**
 * Writes ops to a Doc. Content typed in Docs has no named range yet, so a step that
 * cannot find one adopts the Doc first and tries again.
 */
export async function commitOpsLive(
  google: DocsWriter,
  token: string,
  fileId: string,
  start: DocsDocument,
  ops: Op[],
  options: CommitLiveOptions = {},
): Promise<void> {
  // Refuse before the first write: a later step failing would leave the Doc half committed.
  for (const op of ops) {
    if (!SUPPORTED.has(op.op)) throw new Error(`Live commit does not support ${op.op}`);
    if (op.op === "setMetadata" && op.value === "") throw new Error("Live commit cannot delete metadata keys");
  }
  const folded = foldInserts(ops);
  for (const op of folded) {
    if (op.op === "insertBlock" && op.block.rows.flat().some((cell) => cell.children.some((node) => node.tag === "img"))) {
      throw new Error("Live commit does not support inserting images inside a block");
    }
    if (op.op === "insertProse" && op.node.tag === "img") {
      resolveImageUri(options.mediaBase, op.node.image?.driveFileId ?? "", { doc: start, signMedia: options.signMedia });
    }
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
    const write = (requests: object[]) => (requests.length > 0 ? google.batchUpdate(token, fileId, requests) : Promise.resolve());
    const insert = async (
      insertOp: Extract<Op, { op: "insertProse" | "insertBlock" }>,
      insertOptions: { mediaBase?: string; imageUri?: string; signMedia?: (id: string) => string } = options,
    ) => {
      if (insertOp.op === "insertProse") {
        const requests = await attempt((d) => insertProseRequests(d, insertOp, insertOptions));
        const pictureId = insertOp.node.tag === "img" ? (insertOp.node.image?.driveFileId ?? "") : "";
        if (pictureId && options.withTempShare) {
          await options.withTempShare(pictureId, () => write(requests));
        } else {
          await write(requests);
        }
        return;
      }
      const table = await attempt((d) => insertBlockTable(d, insertOp));
      await write(table.requests);
      const made = await google.fetchDocument(token, fileId);
      await write(fillBlockTable(findInsertedTable(made, table.from), insertOp.block));
    };
    if (op.op === "insertProse" || op.op === "insertBlock") {
      await insert(op);
    } else if (op.op === "insertSection") {
      await write(await attempt((d) => insertSectionRequests(d, op)));
    } else if (op.op === "removeNode") {
      await write(await attempt((d) => removeRequests(d, op.nodeId)));
    } else if (op.op === "setTag") {
      await write(await attempt((d) => setTagRequests(d, op.nodeId, op.tag)));
    } else if (op.op === "setBlockOptions") {
      await write(await attempt((d) => setBlockOptionsRequests(d, op.nodeId, op.options)));
    } else if (op.op === "setImage") {
      // Docs keeps no alt text we can set, so only a new picture changes the Doc: swap the old one for it.
      const found = await attempt((d) => findNode(d, op.nodeId));
      const node = found.node;
      if (found.inBlock || node.kind !== "prose") throw new Error("Live commit can only replace a picture that sits on the page, not in a block");
      if (node.tag === "img" && node.image?.driveFileId === op.driveFileId) continue;
      imageUri(options.mediaBase, op.driveFileId); // refuse before the old picture is removed
      const place = await attempt((d) => locateTopLevel(d, op.nodeId));
      await write(await attempt((d) => removeRequests(d, op.nodeId)));
      doc = await google.fetchDocument(token, fileId);
      await insert({
        op: "insertProse",
        sectionId: place.sectionId,
        index: place.index,
        node: { kind: "prose", id: op.nodeId, tag: "img", image: { driveFileId: op.driveFileId, alt: op.alt } },
      });
    } else if (op.op === "moveNode") {
      // Take the node out, then put the same content back where it goes, under the same id.
      // Bold, italic and links carry over, in a paragraph and inside a block's cells.
      const found = await attempt((d) => findNode(d, op.nodeId));
      if (found.inBlock) throw new Error("Live commit cannot move a paragraph out of a block");
      const node = found.node;
      // Refuse before the removal: a node that cannot be written back must not be taken out.
      const inner = node.kind === "block" ? node.rows.flat().flatMap((cell) => cell.children) : [node];
      if (node.kind === "block" && inner.some((item) => item.tag === "img")) {
        throw new Error("Live commit does not support moving images inside a block");
      }
      // Capture the fetchable URI before delete: Docs drops the old object, and a reinsert needs a URL.
      let movedImageUri: string | undefined;
      if (node.kind === "prose" && node.tag === "img") {
        const movedId = node.image?.driveFileId ?? "";
        const uri = resolveImageUri(options.mediaBase, movedId, { doc });
        // An uploaded image is signed again at insert time: a token captured now could expire first.
        if (!/^m_[a-z0-9]{8}$/.test(movedId)) movedImageUri = uri;
      }
      await write(await attempt((d) => removeRequests(d, op.nodeId)));
      doc = await google.fetchDocument(token, fileId);
      await insert(
        node.kind === "block"
          ? { op: "insertBlock", sectionId: op.toSectionId, index: op.index, block: node }
          : { op: "insertProse", sectionId: op.toSectionId, index: op.index, node },
        movedImageUri ? { ...options, imageUri: movedImageUri } : options,
      );
    } else {
      await write(await attempt((d) => buildCommitRequests(d, step).requests));
    }
  }
}
