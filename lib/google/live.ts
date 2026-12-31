import { buildAdoptRequests, buildCommitRequests } from "@/lib/google/commit";
import { removeRequests, setBlockOptionsRequests, findNode, locateTopLevel, setTagRequests } from "@/lib/google/edit";
import {
  fillBlockTable,
  findInsertedTable,
  insertBlockTable,
  imageUri,
  assertCellDest,
  insertCellProseRequests,
  insertProseRequests,
  insertSectionRequests,
  resolveImageUri,
  setBlockImageRequests,
} from "@/lib/google/insert";
import { applyMetadataOps } from "@/lib/google/metadata";
import { isCellMove, type Block, type DocsDocument, type Op, type Prose } from "@/lib/page/types";
import { FIRST_SECTION_ID, namedRangeSpecs, parseDocument } from "@/lib/page/parse";

/** The slice of the Google client a live commit needs. */
export type DocsWriter = {
  fetchDocument(token: string, fileId: string): Promise<DocsDocument>;
  batchUpdate(token: string, fileId: string, requests: object[]): Promise<unknown>;
};

const SUPPORTED = new Set<string>([
  "replaceText",
  "setMetadata",
  "insertProse",
  "insertCellProse",
  "insertBlock",
  "insertSection",
  "removeNode",
  "setTag",
  "setBlockOptions",
  "moveNode",
  "setImage",
]);

function isList(tag: Prose["tag"]): boolean {
  return tag === "ul" || tag === "ol";
}

/**
 * Edits to a node inserted earlier in the same commit (typing into a new
 * paragraph, restyling it) are folded into the insert, so the Doc is written
 * once with the node's final content instead of insert-then-edit.
 */
function dropFoldedNode(out: Op[], nodeId: string): boolean {
  const at = out.findIndex(
    (prior) =>
      (prior.op === "insertProse" && prior.node.id === nodeId) ||
      (prior.op === "insertCellProse" && prior.node.id === nodeId) ||
      (prior.op === "insertBlock" && prior.block.id === nodeId),
  );
  if (at !== -1) {
    out.splice(at, 1);
    return true;
  }
  for (const prior of out) {
    if (prior.op !== "insertBlock") continue;
    for (const row of prior.block.rows) {
      for (const cell of row) {
        const index = cell.children.findIndex((child) => child.id === nodeId);
        if (index !== -1) {
          cell.children.splice(index, 1);
          return true;
        }
      }
    }
  }
  return false;
}

export function foldInserts(ops: Op[]): Op[] {
  const fresh = new Map<string, Prose>();
  const blocks = new Map<string, Block>();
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
    if (op.op === "insertCellProse") {
      const copy = { ...op, node: structuredClone(op.node) };
      const block = blocks.get(copy.blockId);
      const cell = block?.rows[copy.row]?.[copy.col];
      if (cell) {
        const at = Math.min(Math.max(copy.index, 0), cell.children.length);
        cell.children.splice(at, 0, copy.node);
        fresh.set(copy.node.id, copy.node);
        continue;
      }
      fresh.set(copy.node.id, copy.node);
      out.push(copy);
      continue;
    }
    if (op.op === "removeNode" && fresh.has(op.nodeId)) {
      // Inserted and removed in one commit: neither is written.
      if (dropFoldedNode(out, op.nodeId)) {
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

/** Runs of replaceText (or setMetadata) go in one step; every other op is its own step, since it can move the indexes after it. */
function steps(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (last && ((op.op === "replaceText" && last[0].op === "replaceText") || (op.op === "setMetadata" && last[0].op === "setMetadata"))) {
      last.push(op);
    } else {
      out.push([op]);
    }
  }
  return out;
}

export type CommitLiveOptions = {
  mediaBase?: string;
  /** Appends a short-lived signed query to uploaded-media URLs so Google can fetch them (#353). */
  mediaQuery?: (mediaId: string) => string;
  /**
   * Wraps each image insert the way a temporary public Drive share will (#20).
   * Dev-mock supplies a simulation that never calls Google (#265).
   */
  withTempShare?: <T>(driveFileId: string, run: () => Promise<T>) => Promise<T>;
};

/**
 * True when any op targets an existing node or section whose named range is not
 * yet in the Doc, and adopting `doc` now would create that range. Adopting once
 * up front keeps deterministic ids aligned with the editor's page before earlier
 * steps (such as inserts or metadata edits) shift indexes (#451).
 */
function needsUpfrontAdopt(doc: DocsDocument, ops: readonly Op[]): boolean {
  const existing = new Set<string>();
  for (const [key, group] of Object.entries(doc.namedRanges ?? {})) {
    existing.add(key);
    if (group?.name) existing.add(group.name);
  }
  const created = new Set<string>();
  const needed = new Set<string>();
  const wantNode = (id: string) => {
    if (!created.has(id) && !existing.has(`pg/node/${id}`)) needed.add(`pg/node/${id}`);
  };
  const wantSection = (id: string) => {
    if (id !== FIRST_SECTION_ID && !created.has(id) && !existing.has(`pg/section/${id}`)) {
      needed.add(`pg/section/${id}`);
    }
  };
  for (const op of ops) {
    switch (op.op) {
      case "replaceText":
      case "setTag":
      case "setBlockOptions":
      case "setImage":
        wantNode(op.nodeId);
        break;
      case "removeNode":
        if (!created.has(op.nodeId)) {
          if (!existing.has(`pg/node/${op.nodeId}`) && !existing.has(`pg/section/${op.nodeId}`)) {
            needed.add(`pg/node/${op.nodeId}`);
            if (op.nodeId !== FIRST_SECTION_ID) needed.add(`pg/section/${op.nodeId}`);
          }
        }
        break;
      case "moveNode":
        wantNode(op.nodeId);
        if (isCellMove(op)) wantNode(op.toBlockId);
        else wantSection(op.toSectionId);
        break;
      case "insertProse":
        wantSection(op.sectionId);
        created.add(op.node.id);
        break;
      case "insertBlock":
        wantSection(op.sectionId);
        created.add(op.block.id);
        for (const row of op.block.rows) {
          for (const cell of row) {
            for (const child of cell.children) created.add(child.id);
          }
        }
        break;
      case "insertCellProse":
        wantNode(op.blockId);
        created.add(op.node.id);
        break;
      case "insertSection":
        if (op.id) created.add(op.id);
        break;
      case "setMetadata":
        break;
    }
  }
  if (needed.size === 0) return false;
  return namedRangeSpecs(doc).some((spec) => needed.has(spec.name));
}

/**
 * Writes ops to a Doc. Content typed in Docs has no named range yet, so an
 * unadopted Doc is adopted before mutating steps run (and any later step that
 * still misses a range falls back to adopting and retrying).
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
  }
  const folded = foldInserts(ops);
  for (const op of folded) {
    if (op.op === "insertBlock") {
      // Refuse before the first write when a picture in a cell cannot be fetched by Google.
      for (const cell of op.block.rows.flat()) {
        for (const node of cell.children) {
          if (node.tag === "img") resolveImageUri(options.mediaBase, node.image?.driveFileId ?? "", { doc: start, mediaQuery: options.mediaQuery });
        }
      }
    }
    if ((op.op === "insertProse" || op.op === "insertCellProse") && op.node.tag === "img") {
      resolveImageUri(options.mediaBase, op.node.image?.driveFileId ?? "", { doc: start, mediaQuery: options.mediaQuery });
    }
  }
  let doc = start;
  if (needsUpfrontAdopt(doc, folded)) {
    const adopt = buildAdoptRequests(doc).requests;
    if (adopt.length > 0) {
      await google.batchUpdate(token, fileId, adopt);
      doc = await google.fetchDocument(token, fileId);
    }
  }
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
      insertOp: Extract<Op, { op: "insertProse" | "insertCellProse" | "insertBlock" }>,
      insertOptions: { mediaBase?: string; imageUri?: string; mediaQuery?: (id: string) => string } = options,
    ) => {
      if (insertOp.op === "insertProse" || insertOp.op === "insertCellProse") {
        const requests = await attempt((d) =>
          insertOp.op === "insertProse" ? insertProseRequests(d, insertOp, insertOptions) : insertCellProseRequests(d, insertOp, insertOptions),
        );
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
      const fill = fillBlockTable(findInsertedTable(made, table.from), insertOp.block, options);
      const pictureIds = insertOp.block.rows
        .flat()
        .flatMap((cell) => cell.children)
        .flatMap((node) => (node.tag === "img" && node.image?.driveFileId ? [node.image.driveFileId] : []));
      // Every picture in the block is shared while the one write runs, like a picture on the page.
      let run: () => Promise<unknown> = () => write(fill);
      for (const id of pictureIds) {
        const inner = run;
        run = () => (options.withTempShare ? options.withTempShare(id, inner) : inner());
      }
      await run();
    };
    if (op.op === "insertProse" || op.op === "insertCellProse" || op.op === "insertBlock") {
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
      if (node.kind !== "prose") throw new Error("Live commit can only replace a picture, not a block");
      if (node.tag === "img" && node.image?.driveFileId === op.driveFileId) continue;
      imageUri(options.mediaBase, op.driveFileId, options.mediaQuery); // refuse before the old picture is removed
      if (found.inBlock) {
        if (node.tag !== "img") throw new Error("Live commit can only replace a picture that is already in the block");
        const requests = await attempt((d) => setBlockImageRequests(d, op.nodeId, op.driveFileId, options));
        await (options.withTempShare ? options.withTempShare(op.driveFileId, () => write(requests)) : write(requests));
        continue;
      }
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
      const node = found.node;
      if (isCellMove(op)) {
        if (node.kind !== "prose") throw new Error("Live commit cannot nest blocks");
        await attempt((d) => assertCellDest(d, { blockId: op.toBlockId, row: op.row, col: op.col }));
      } else {
        const page = await attempt((d) => parseDocument(d));
        if (!page.sections.some((section) => section.id === op.toSectionId)) {
          throw new Error(`Missing named range for ${op.toSectionId}`);
        }
        if (node.kind === "block" && found.inBlock) throw new Error("Live commit cannot nest blocks");
      }
      // Refuse before the removal: a node that cannot be written back must not be taken out.
      const inner = node.kind === "block" ? node.rows.flat().flatMap((cell) => cell.children) : [node];
      if (node.kind === "block" && inner.some((item) => item.tag === "img")) {
        throw new Error("Live commit does not support moving images inside a block");
      }
      // Capture the fetchable URI before delete: Docs drops the old object, and a reinsert needs a URL.
      let movedImageUri: string | undefined;
      if (node.kind === "prose" && node.tag === "img") {
        movedImageUri = resolveImageUri(options.mediaBase, node.image?.driveFileId ?? "", { doc, mediaQuery: options.mediaQuery });
      }
      await write(await attempt((d) => removeRequests(d, op.nodeId)));
      doc = await google.fetchDocument(token, fileId);
      if (isCellMove(op)) {
        if (node.kind !== "prose") throw new Error("Live commit cannot nest blocks");
        const insertOptions = movedImageUri ? { ...options, imageUri: movedImageUri } : options;
        const requests = await attempt((d) =>
          insertCellProseRequests(
            d,
            { op: "insertCellProse", blockId: op.toBlockId, row: op.row, col: op.col, index: op.index, node },
            insertOptions,
          ),
        );
        const pictureId = node.tag === "img" ? (node.image?.driveFileId ?? "") : "";
        if (pictureId && options.withTempShare) {
          await options.withTempShare(pictureId, () => write(requests));
        } else {
          await write(requests);
        }
      } else {
        await insert(
          node.kind === "block"
            ? { op: "insertBlock", sectionId: op.toSectionId, index: op.index, block: node }
            : { op: "insertProse", sectionId: op.toSectionId, index: op.index, node },
          movedImageUri ? { ...options, imageUri: movedImageUri } : options,
        );
      }
    } else if (op.op === "setMetadata") {
      await applyMetadataOps(google, token, fileId, doc, step as Extract<Op, { op: "setMetadata" }>[]);
    } else {
      await write(await attempt((d) => buildCommitRequests(d, step).requests));
    }
  }
}
