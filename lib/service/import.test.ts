import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { getImport } from "@/lib/import/store";
import { baseSnapshot, recordSnapshot } from "@/lib/snapshots/store";
import { parseDocument } from "@/lib/page/parse";
import { recordAudit } from "@/lib/audit";
import { fake, makeDoc } from "@/lib/testing/fake-doc";
import { applyDraftOps } from "./import";
import { importAndPublish, importPage, publish, ServiceError, type ServiceContext } from "./index";
import type { GoogleClient } from "@/lib/google/content-provider";
import type { Op, Page } from "@/lib/page/types";
import { googleSource } from "@/lib/testing/source";

describe("applyDraftOps (#451)", () => {
  const emptyBase: Page = { fileId: "doc1", revisionId: "", path: "page", metadata: {}, sections: [] };
  const populatedBase: Page = {
    fileId: "doc1",
    revisionId: "r1",
    path: "page",
    metadata: { title: "Original" },
    sections: [
      {
        id: "s_start",
        style: [],
        children: [{ kind: "prose", id: "n_keep", tag: "p", text: "Keep" }],
      },
    ],
  };

  test("returns null when ops are empty or target nodes absent from an empty first-import base", () => {
    assert.equal(applyDraftOps(emptyBase, undefined), null);
    assert.equal(applyDraftOps(emptyBase, []), null);
    assert.equal(
      applyDraftOps(emptyBase, [
        { op: "replaceText", nodeId: "n_ephemeral", text: "Edited" },
        { op: "insertCellProse", blockId: "b_missing", row: 0, col: 0, index: 0, node: { kind: "prose", id: "n_new", tag: "p", text: "Hi" } },
      ]),
      null,
    );
  });

  test("skips ops targeting missing nodes while still applying valid ops", () => {
    const ops: Op[] = [
      { op: "replaceText", nodeId: "n_missing", text: "Ignored" },
      { op: "replaceText", nodeId: "n_keep", text: "Updated" },
      { op: "setMetadata", key: "title", value: "Draft Title" },
    ];
    const draft = applyDraftOps(populatedBase, ops);
    assert.ok(draft);
    assert.equal(draft.metadata.title, "Draft Title");
    assert.equal(draft.sections[0]!.children[0]!.kind === "prose" && draft.sections[0]!.children[0]!.text, "Updated");
  });

  test("applies metadata ops even on an empty first-import base when node ops are skipped", () => {
    const draft = applyDraftOps(emptyBase, [
      { op: "replaceText", nodeId: "n_ephemeral", text: "Skipped" },
      { op: "setMetadata", key: "title", value: "New Title" },
    ]);
    assert.ok(draft);
    assert.equal(draft.metadata.title, "New Title");
  });

  test("re-throws errors other than missing target node or cell", () => {
    assert.throws(
      () => applyDraftOps(populatedBase, [{ op: "bogus" } as unknown as Op]),
      /Unknown op bogus/,
    );
  });
});

const url = testDatabaseUrl();

describe("import service", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    await resetTestDatabase(url!);
  });
  beforeEach(async () => {
    await query("DELETE FROM page_snapshots");
    await query("DELETE FROM page_imports");
  });
  after(async () => {
    await closeDatabase();
  });

  const ctx = (google: GoogleClient, extra: Partial<ServiceContext> = {}): ServiceContext => ({ actor: { sub: "u1", client: "api" }, source: googleSource("tok", google), requestId: "r", ...extra });

  test("a dry run reports and writes nothing", async () => {
    const f = fake(makeDoc(["Title", "Body"], false));
    const result = await importPage(ctx(f.google), "doc1", { dryRun: true });
    assert.equal(result.dryRun, true);
    assert.equal(result.firstImport, true);
    assert.equal(f.writes.length, 0);
    assert.equal(result.adopt.adopted, 2);
    assert.ok(result.changes.some((change) => change.kind === "node.untracked"));
    assert.equal(await baseSnapshot("doc1"), null);
    const row = await getImport(result.importId);
    assert.equal(row?.dryRun, true);
    assert.equal(row?.docAuthor, "pat@example.com");
  });

  test("the first real import adopts, snapshots, and a second import of the same revision writes nothing", async () => {
    const f = fake(makeDoc(["Title", "Body"], false));
    const first = await importPage(ctx(f.google), "doc1", { dryRun: false });
    assert.equal(f.writes.length, 1);
    assert.equal(first.adopt.adopted, 2);
    const snapshot = await baseSnapshot("doc1");
    assert.equal(snapshot?.source, "import");
    assert.equal(snapshot?.importId, first.importId);
    assert.equal(snapshot?.revisionId, first.toRevisionId);

    const second = await importPage(ctx(f.google), "doc1", { dryRun: false });
    assert.equal(f.writes.length, 1);
    assert.deepEqual(second.changes, []);
    assert.equal(second.fromRevisionId, first.toRevisionId);
    assert.equal(second.adopt.adopted, 0);
  });

  test("an edit made in Google Docs shows up as a text change between the two revisions", async () => {
    const f = fake(makeDoc(["Title", "Body"], true));
    const first = await importPage(ctx(f.google), "doc1", { dryRun: false });
    f.edit(1, "Body, edited");
    const dry = await importPage(ctx(f.google), "doc1", { dryRun: true });
    assert.equal(dry.fromRevisionId, first.toRevisionId);
    assert.notEqual(dry.toRevisionId, first.toRevisionId);
    assert.deepEqual(dry.changes.map((c) => c.kind), ["prose.text"]);
    assert.equal((await baseSnapshot("doc1"))?.revisionId, first.toRevisionId, "a dry run leaves the base alone");
    const real = await importPage(ctx(f.google), "doc1", { dryRun: false });
    assert.equal((await baseSnapshot("doc1"))?.revisionId, real.toRevisionId);
    assert.equal(real.docAuthor, "pat@example.com");
  });

  test("a draft that changed the same text conflicts; manual holds the snapshot back", async () => {
    const f = fake(makeDoc(["Title", "Body"], true));
    await importPage(ctx(f.google), "doc1", { dryRun: false });
    const base = await baseSnapshot("doc1");
    f.edit(1, "Doc says this");
    const result = await importPage(ctx(f.google), "doc1", { dryRun: false, draftOps: [{ op: "replaceText", nodeId: "n1", text: "Draft says that" }] });
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.needsReview, true);
    assert.equal((await baseSnapshot("doc1"))?.revisionId, base?.revisionId, "no new base until the conflict is settled");
    const docWins = await importPage(ctx(f.google), "doc1", { dryRun: false, policy: "doc-wins", draftOps: [{ op: "replaceText", nodeId: "n1", text: "Draft says that" }] });
    assert.equal(docWins.needsReview, false);
    assert.equal(docWins.conflicts[0]!.kept, "doc");
    assert.notEqual((await baseSnapshot("doc1"))?.revisionId, base?.revisionId);
  });

  test("pending suggestions are reported, and block a public publish unless allowed", async () => {
    const f = fake(makeDoc(["Title", "Body"], true));
    f.suggest();
    const result = await importPage(ctx(f.google), "doc1", { dryRun: true });
    assert.equal(result.opaque.suggestions, 1);
    await assert.rejects(publish(ctx(f.google), "doc1", { public: true }), (error: unknown) => error instanceof ServiceError && error.code === "suggestions_pending");
  });

  test("importAndPublish pins the publish to the imported revision and records the link", async () => {
    const f = fake(makeDoc(["Title", "Body"], true));
    const done = await importAndPublish(ctx(f.google), "doc1", {});
    assert.equal(done.reason, null);
    assert.equal(done.publish?.response.ok, true);
    assert.equal(done.publish?.audit.resultRevisionId, done.import.toRevisionId);
    assert.equal(done.publish?.audit.importId, done.import.importId);
  });

  test("importAndPublish holds back when a conflict needs a person", async () => {
    const f = fake(makeDoc(["Title", "Body"], true));
    await importPage(ctx(f.google), "doc1", { dryRun: false });
    f.edit(1, "Doc says this");
    const held = await importAndPublish(ctx(f.google), "doc1", { draftOps: [{ op: "replaceText", nodeId: "n1", text: "Draft" }] });
    assert.equal(held.reason, "conflicts");
    assert.equal(held.publish, null);
  });

  test("a read-only credential cannot import; the folder allow-list applies", async () => {
    const f = fake(makeDoc(["Title"], true));
    await assert.rejects(importPage(ctx(f.google, { scopes: new Set(["pages:read" as const]) }), "doc1"), /pages:import/);
    await assert.rejects(importPage(ctx(f.google, { source: googleSource("tok", f.google, ["folderfolderfolder"]) }), "doc1"), (error: unknown) => error instanceof ServiceError && error.code === "forbidden");
  });

  test("snapshots keep ids stable: a Doc with untracked content parses to the same page after adopt", async () => {
    const f = fake(makeDoc(["Title", "Body"], false));
    await importPage(ctx(f.google), "doc1", { dryRun: false });
    const first = parseDocument(f.doc);
    const second = parseDocument(structuredClone(f.doc));
    assert.deepEqual(first.sections.map((s) => s.children.map((n) => n.id)), second.sections.map((s) => s.children.map((n) => n.id)));
    await recordSnapshot({ page: first, source: "commit", actorSub: "u1" });
  });

  test("a dry run with draftOps targeting nodes absent from the base snapshot succeeds instead of failing (#451)", async () => {
    const f = fake(makeDoc(["Title", "Body"], false));
    const result = await importPage(ctx(f.google), "doc1", {
      dryRun: true,
      policy: "manual",
      draftOps: [{ op: "replaceText", nodeId: "n_ephemeral_absent", text: "Local edit" }],
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.firstImport, true);
    assert.equal(result.ok, true);
    assert.deepEqual(result.conflicts, []);
    assert.ok(result.changes.some((change) => change.kind === "node.untracked"));
  });

  test("an audit entry carries the import id, the Drive author and the change count", async () => {
    await query("DELETE FROM audit_events").catch(() => undefined);
    await recordAudit({ event: "page.import", outcome: "ok", actorSub: "u1", client: "api", fileId: "doc1", importId: "imp_abc", docAuthor: "pat@example.com", changeCount: 3 });
    await recordAudit({ event: "page.publish", outcome: "ok", actorSub: "u1", client: "api", fileId: "doc1", importId: "imp_abc", docAuthor: "pat@example.com", changeCount: 3 });
    const rows = await query<{ event: string; import_id: string; doc_author: string; change_count: number }>("SELECT event, import_id, doc_author, change_count FROM audit_events ORDER BY id");
    assert.deepEqual(rows.map((row) => [row.event, row.import_id, row.doc_author, row.change_count]), [["page.import", "imp_abc", "pat@example.com", 3], ["page.publish", "imp_abc", "pat@example.com", 3]]);
  });
});

