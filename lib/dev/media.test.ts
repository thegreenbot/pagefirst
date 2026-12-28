import { googleSource } from "@/lib/testing/source";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { readMedia, saveMedia } from "@/lib/media";
import { commit, createPage } from "@/lib/service";
import type { ServiceContext } from "@/lib/service";
import type { Op, Prose } from "@/lib/page/types";
import {
  DEV_MEDIA_SEED_IDS,
  listDevMediaIds,
  mockMediaBase,
  pendingTempShares,
  readDevMedia,
  resetDevMedia,
  saveDevMedia,
  withSimulatedTempShare,
} from "./media";
import { MockDocs } from "./mock-docs";

const KEYS = ["PAGEFIRST_DEV_MOCK", "PAGEFIRST_DEV_MEDIA_DISK", "APP_URL", "NODE_ENV", "DATABASE_URL", "VERCEL", "VERCEL_ENV", "PAGEFIRST_EDITION"] as const;
const savedEnv = KEYS.map((key) => [key, process.env[key]] as const);

function assignEnv(key: string, value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

describe("dev-mock media store (#265)", () => {
  let diskRoot: string | undefined;

  function enableMock(extra: Record<string, string> = {}): void {
    process.env.PAGEFIRST_DEV_MOCK = "1";
    assignEnv("NODE_ENV", "development");
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.PAGEFIRST_EDITION;
    delete process.env.DATABASE_URL;
    delete process.env.PAGEFIRST_DEV_MEDIA_DISK;
    for (const [key, value] of Object.entries(extra)) process.env[key] = value;
  }

  beforeEach(() => {
    enableMock();
    resetDevMedia();
  });

  afterEach(() => {
    resetDevMedia(diskRoot);
    if (diskRoot) {
      rmSync(diskRoot, { recursive: true, force: true });
      diskRoot = undefined;
    }
    for (const [key, value] of savedEnv) assignEnv(key, value);
  });

  test("seeds sample-studio and extras so fixture image blocks resolve", async () => {
    assert.deepEqual(listDevMediaIds(), [...DEV_MEDIA_SEED_IDS].sort());
    assert.ok(DEV_MEDIA_SEED_IDS.includes("sample-studio"));
    const studio = await readDevMedia("sample-studio");
    assert.equal(studio?.mime, "image/svg+xml");
    assert.match(new TextDecoder().decode(studio!.bytes), /Studio/);
    const portrait = await readDevMedia("sample-portrait");
    assert.match(new TextDecoder().decode(portrait!.bytes), /Portrait/);
  });

  test("uploads and serves bytes through the public media helpers while mock is on", async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const { id } = await saveMedia(png, "image/png");
    assert.match(id, /^m_[a-z0-9]{8}$/);
    const served = await readMedia(id);
    assert.equal(served?.mime, "image/png");
    assert.deepEqual(served?.bytes, png);
    assert.equal(await readMedia("missing"), null);
  });

  test("optional disk store under .pagefirst-dev/media survives a memory reset reload", async () => {
    diskRoot = mkdtempSync(join(tmpdir(), "pf-media-"));
    enableMock({ PAGEFIRST_DEV_MEDIA_DISK: "1" });
    resetDevMedia(diskRoot);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    const { id } = await saveDevMedia(png, "image/png", diskRoot);
    const names = readdirSync(join(diskRoot, ".pagefirst-dev", "media"));
    assert.ok(names.some((name) => name.startsWith(id)));
    assert.deepEqual(readFileSync(join(diskRoot, ".pagefirst-dev", "media", `${id}.png`)), Buffer.from(png));

    // Drop memory and reload from disk the way a new process would.
    const holder = globalThis as typeof globalThis & { __pagefirstDevMedia?: Map<string, unknown>; __pagefirstDevMediaDiskLoaded?: boolean };
    delete holder.__pagefirstDevMedia;
    delete holder.__pagefirstDevMediaDiskLoaded;
    const again = await readDevMedia(id, diskRoot);
    assert.deepEqual(again?.bytes, png);
  });

  test("simulated temp share creates then removes, and a mid-flight failure still clears it", async () => {
    assert.deepEqual(pendingTempShares(), []);
    await withSimulatedTempShare("m_abcd1234", async () => {
      assert.equal(pendingTempShares().length, 1);
      assert.equal(pendingTempShares()[0]!.driveFileId, "m_abcd1234");
    });
    assert.deepEqual(pendingTempShares(), []);

    await assert.rejects(
      withSimulatedTempShare("m_deadbeef", async () => {
        assert.equal(pendingTempShares().length, 1);
        throw new Error("killed mid insert");
      }),
      /killed mid insert/,
    );
    assert.deepEqual(pendingTempShares(), [], "finally must drop the simulated share");
  });

  test("mockMediaBase falls back to the local dev origin", () => {
    assert.equal(mockMediaBase({}), "http://127.0.0.1:3847");
    assert.equal(mockMediaBase({ APP_URL: "https://app.example/" }), "https://app.example");
  });

  test("live image insert through the mock Docs uses /api/media URLs and the simulated share", async () => {
    enableMock();
    const mock = new MockDocs();
    const ctx: ServiceContext = {
      actor: { sub: "dev-mock", client: "ui" },
      source: googleSource("dev-mock-access-token", mock.client()),
      requestId: "r-media",
    };
    const created = await createPage(ctx, "Photos");
    assert.equal(created.sample, false);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const { id } = await saveMedia(png, "image/png");
    const img: Prose = { kind: "prose", id: "n_img", tag: "img", image: { driveFileId: id, alt: "A plant" } };
    const ops: Op[] = [{ op: "insertProse", sectionId: created.page.sections[0]!.id, index: 0, node: img }];
    const result = await commit(ctx, created.page.fileId, created.page.revisionId, ops);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    const node = result.page.sections[0]!.children[0] as Prose;
    assert.equal(node.tag, "img");
    // Docs keeps no alt text; the draft stores alt, the Doc only holds the picture id.
    assert.equal(node.image?.driveFileId, id);
    assert.deepEqual(pendingTempShares(), []);
    const insert = mock.log
      .flatMap((entry) => entry.requests)
      .find((req): req is { insertInlineImage: { uri: string } } => "insertInlineImage" in req);
    assert.ok(insert);
    assert.equal(insert.insertInlineImage.uri, `http://127.0.0.1:3847/api/media/${id}`);
  });

  test("moving an uploaded picture into a cell resolves the media URI before the source is removed", async () => {
    enableMock();
    const mock = new MockDocs();
    const ctx: ServiceContext = {
      actor: { sub: "dev-mock", client: "ui" },
      source: googleSource("dev-mock-access-token", mock.client()),
      requestId: "r-media-move",
    };
    const created = await createPage(ctx, "Photos");
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const { id } = await saveMedia(png, "image/png");
    const img: Prose = { kind: "prose", id: "n_img", tag: "img", image: { driveFileId: id, alt: "A plant" } };
    const block = {
      kind: "block" as const,
      id: "blk",
      name: "columns",
      options: [] as string[],
      rows: [[{ id: "c1", children: [{ kind: "prose" as const, id: "t1", tag: "p" as const, text: "Left" }] }, { id: "c2", children: [{ kind: "prose" as const, id: "t2", tag: "p" as const, text: "Right" }] }]],
    };
    let result = await commit(ctx, created.page.fileId, created.page.revisionId, [
      { op: "insertProse", sectionId: created.page.sections[0]!.id, index: 0, node: img },
      { op: "insertBlock", sectionId: created.page.sections[0]!.id, index: 1, block },
    ]);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    result = await commit(ctx, result.page.fileId, result.page.revisionId, [
      { op: "moveNode", nodeId: "n_img", toBlockId: "blk", row: 0, col: 1, index: 1 },
    ]);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    const columns = result.page.sections[0]!.children.find((n) => n.kind === "block");
    assert.ok(columns && columns.kind === "block");
    if (!columns || columns.kind !== "block") return;
    assert.equal(columns.rows[0]![1]!.children.some((child) => child.tag === "img" && child.image?.driveFileId === id), true);
    assert.equal(result.page.sections[0]!.children.some((child) => child.id === "n_img"), false);
  });

  test("an image inserted into a columns cell is fetched with the mock media URL", async () => {
    enableMock();
    const mock = new MockDocs();
    const ctx: ServiceContext = {
      actor: { sub: "dev-mock", client: "ui" },
      source: googleSource("dev-mock-access-token", mock.client()),
      requestId: "r-cell-media",
    };
    const created = await createPage(ctx, "Columns");
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const { id } = await saveMedia(png, "image/png");
    const block = {
      kind: "block" as const,
      id: "blk",
      name: "columns",
      options: [],
      rows: [[{ id: "c1", children: [{ kind: "prose" as const, id: "t", tag: "p" as const, text: "Left" }] }, { id: "c2", children: [] }]],
    };
    let result = await commit(ctx, created.page.fileId, created.page.revisionId, [
      { op: "insertBlock", sectionId: created.page.sections[0]!.id, index: 0, block },
    ]);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    const inserted = result.page.sections[0]!.children.find((n) => n.kind === "block");
    assert.ok(inserted && inserted.kind === "block");
    result = await commit(ctx, result.page.fileId, result.page.revisionId, [
      { op: "insertCellProse", blockId: inserted.id, row: 0, col: 0, index: 1, node: { kind: "prose", id: "pic", tag: "img", image: { driveFileId: id, alt: "Side" } } },
      { op: "insertCellProse", blockId: inserted.id, row: 0, col: 1, index: 0, node: { kind: "prose", id: "pic2", tag: "img", image: { driveFileId: id, alt: "" } } },
    ]);
    assert.ok(result.ok, JSON.stringify(result));
    if (!result.ok) return;
    const columns = result.page.sections[0]!.children.find((n) => n.kind === "block");
    assert.ok(columns && columns.kind === "block");
    assert.equal(columns.rows[0]![0]!.children[0]!.text, "Left");
    assert.equal(columns.rows[0]![0]!.children[1]!.tag, "img");
    assert.equal(columns.rows[0]![1]!.children[0]!.tag, "img");
    const uris = mock.log
      .flatMap((entry) => entry.requests)
      .filter((req): req is { insertInlineImage: { uri: string } } => "insertInlineImage" in req)
      .map((req) => req.insertInlineImage.uri);
    assert.ok(uris.some((uri) => uri === `http://127.0.0.1:3847/api/media/${id}`));
  });
});
