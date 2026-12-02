/**
 * Contract test for the import flow against the real Google Docs and Drive APIs
 * (#32, #34, #42). Same secrets and throwaway-Doc approach as
 * google-docs.contract.test.ts. It checks the Docs behaviour the import code
 * assumes: how named ranges survive pasted text, edits, merged paragraphs and
 * copied ranges, that adopt converges, and what Drive says about the last edit.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { batchUpdate, createDocument, driveMeta, fetchDocument } from "@/lib/google/docs";
import { planAdopt } from "@/lib/google/adopt";
import { countSuggestions } from "@/lib/google/suggestions";
import { diffPages } from "@/lib/page/diff";
import { duplicateIds, parseDocument } from "@/lib/page/parse";
import type { DocsDocument, Page } from "@/lib/page/types";

const clientId = process.env.TEST_GOOGLE_CLIENT_ID;
const clientSecret = process.env.TEST_GOOGLE_CLIENT_SECRET;
const refreshToken = process.env.TEST_GOOGLE_REFRESH_TOKEN;
const configured = Boolean(clientId && clientSecret && refreshToken);

async function exchangeRefreshToken(): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, refresh_token: refreshToken!, grant_type: "refresh_token" }),
  });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status})`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error("Token exchange returned no access token");
  return json.access_token;
}

async function deleteFile(token: string, fileId: string): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok && res.status !== 404) throw new Error(`Drive delete failed (${res.status})`);
}

const ids = (page: Page) => page.sections.flatMap((section) => section.children.map((node) => node.id));

/** The index span of the paragraph whose text starts with `prefix`. */
function paragraphSpan(doc: DocsDocument, prefix: string): { startIndex: number; endIndex: number } {
  for (const el of doc.body?.content ?? []) {
    const text = (el.paragraph?.elements ?? []).map((part) => part.textRun?.content ?? "").join("");
    if (text.startsWith(prefix) && typeof el.startIndex === "number" && typeof el.endIndex === "number") return { startIndex: el.startIndex, endIndex: el.endIndex };
  }
  throw new Error(`No paragraph starting with "${prefix}"`);
}

function paragraphText(doc: DocsDocument, prefix: string): string {
  for (const el of doc.body?.content ?? []) {
    const text = (el.paragraph?.elements ?? []).map((part) => part.textRun?.content ?? "").join("");
    if (text.startsWith(prefix)) return text;
  }
  throw new Error(`No paragraph starting with "${prefix}"`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** How long to wait for Drive to publish a newer modifiedTime after a Docs edit. */
const MODIFIED_TIME_POLL_MS = 30_000;

/**
 * files.get can return the modifiedTime from before a Docs write. Drive fills
 * it in afterwards, so poll with backoff until it moves. Stop after 30s so a
 * timestamp that never advances still fails the test.
 */
async function modifiedTimeAfter(token: string, fileId: string, previous: string) {
  const previousMs = Date.parse(previous);
  const deadline = Date.now() + MODIFIED_TIME_POLL_MS;
  let delay = 500;
  let latest = await driveMeta(token, fileId);
  while (Date.now() < deadline && !(latest.modifiedTime && Date.parse(latest.modifiedTime) > previousMs)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 4_000);
    latest = await driveMeta(token, fileId);
  }
  return latest;
}

function rangesOverlap(range: { startIndex?: number; endIndex?: number }, span: { startIndex: number; endIndex: number }): boolean {
  return typeof range.startIndex === "number" && typeof range.endIndex === "number" && range.startIndex < span.endIndex && span.startIndex < range.endIndex;
}

/** pg/node names whose ranges overlap `spans`. Adopt's ranges have to go before a copied name can be the one a node claims. */
function nodeRangeNamesCovering(doc: DocsDocument, spans: { startIndex: number; endIndex: number }[]): string[] {
  const names: string[] = [];
  for (const [key, value] of Object.entries(doc.namedRanges ?? {})) {
    const name = value.name ?? key;
    if (!name.startsWith("pg/node/")) continue;
    const hit = (value.namedRanges ?? []).some((named) => (named.ranges ?? []).some((range) => spans.some((span) => rangesOverlap(range, span))));
    if (hit) names.push(name);
  }
  return names;
}

describe("Import flow against real Google Docs", { skip: configured ? false : "TEST_GOOGLE_* secrets not set" }, () => {
  let token = "";
  let fileId = "";

  before(async () => {
    token = await exchangeRefreshToken();
    const created = await createDocument(token, `pagefirst import contract ${new Date().toISOString()}`);
    fileId = created.documentId!;
    // Text pasted into Docs has no named ranges.
    await batchUpdate(token, fileId, [
      { insertText: { text: "Import title\nPasted one stays\nPasted two stays\nPasted three stays\n", location: { index: 1 } } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 13 }, paragraphStyle: { namedStyleType: "HEADING_1" }, fields: "namedStyleType" } },
    ]);
  });

  after(async () => {
    if (token && fileId) await deleteFile(token, fileId);
  });

  test("adopt tracks pasted content, ids hold across fetches, and a second adopt writes nothing", async () => {
    const doc = await fetchDocument(token, fileId);
    const plan = planAdopt(doc);
    assert.ok(plan.requests.length >= 4, "one named range per untracked paragraph");
    await batchUpdate(token, fileId, plan.requests);

    const adopted = await fetchDocument(token, fileId);
    assert.deepEqual(planAdopt(adopted).requests, [], "a second import makes no Doc writes");
    const again = await fetchDocument(token, fileId);
    assert.deepEqual(ids(parseDocument(adopted)), ids(parseDocument(again)), "ids come from the Doc, not from the parse");
    assert.equal(new Set(ids(parseDocument(adopted))).size, ids(parseDocument(adopted)).length);
  });

  test("an edit made in Google Docs diffs as a text change on the same node", async () => {
    const before = await fetchDocument(token, fileId);
    const beforePage = parseDocument(before);
    const span = paragraphSpan(before, "Pasted one");
    // After the prefix the merge test looks up, and inside the paragraph, so the
    // named range grows. startIndex + 6 lands in "Pasted" and the later lookup misses.
    await batchUpdate(token, fileId, [{ insertText: { text: " and edited", location: { index: span.startIndex + "Pasted one".length } } }]);
    const after = await fetchDocument(token, fileId);
    const changes = diffPages(beforePage, parseDocument(after));
    assert.deepEqual(changes.map((change) => change.kind), ["prose.text"], JSON.stringify(changes.map((change) => change.kind)));
    assert.notEqual(after.revisionId, before.revisionId);
    assert.equal(planAdopt(after).requests.length, 0, "an edit inside a range leaves the Doc fully tracked");
  });

  test("Drive reports the last modified time, and moves it forward on an edit", async () => {
    const first = await driveMeta(token, fileId);
    assert.ok(first.modifiedTime, "files.get returns modifiedTime");
    // modifiedTime can stay inside the same second. Edit only once the baseline is 1.1s old.
    const untilWrite = Date.parse(first.modifiedTime) + 1_100 - Date.now();
    if (untilWrite > 0) await sleep(untilWrite);
    const before = await fetchDocument(token, fileId);
    const span = paragraphSpan(before, "Pasted two");
    // Same fileId as the baseline read. A word inside the paragraph is a content change.
    const inserted = " changed";
    await batchUpdate(token, fileId, [{ insertText: { text: inserted, location: { index: span.startIndex + "Pasted two".length } } }]);
    const after = await fetchDocument(token, fileId);
    assert.ok(before.revisionId && after.revisionId && after.revisionId !== before.revisionId, "batchUpdate must change the Doc revision");
    assert.ok(paragraphText(after, "Pasted two").includes(inserted), "batchUpdate must insert the new text");
    const second = await modifiedTimeAfter(token, fileId, first.modifiedTime);
    assert.ok(
      second.modifiedTime && Date.parse(second.modifiedTime) > Date.parse(first.modifiedTime),
      `modifiedTime did not advance within ${MODIFIED_TIME_POLL_MS / 1000}s (${first.modifiedTime} -> ${second.modifiedTime})`,
    );
    // Whether drive.file returns the last editor is what ADR 0006 asks to learn; report it.
    console.log(`lastModifyingUser present: ${second.lastModifiedBy !== null}`);
  });

  test("merging two paragraphs in Docs still converges: unique ids, one adopt, then no writes", async () => {
    const doc = await fetchDocument(token, fileId);
    const one = paragraphSpan(doc, "Pasted one");
    // Delete the newline between "Pasted one..." and the next paragraph.
    await batchUpdate(token, fileId, [{ deleteContentRange: { range: { startIndex: one.endIndex - 1, endIndex: one.endIndex } } }]);
    const merged = await fetchDocument(token, fileId);
    const page = parseDocument(merged);
    assert.equal(new Set(ids(page)).size, ids(page).length, "no two nodes share an id");
    const plan = planAdopt(merged);
    if (plan.requests.length > 0) await batchUpdate(token, fileId, plan.requests);
    const settled = await fetchDocument(token, fileId);
    assert.deepEqual(planAdopt(settled).requests, [], "adopt converges");
    assert.equal(new Set(ids(parseDocument(settled))).size, ids(parseDocument(settled)).length);
  });

  test("a range copied onto a second paragraph is split: the first keeps the id, the copy gets a new one", async () => {
    let doc = await fetchDocument(token, fileId);
    const kept = paragraphSpan(doc, "Import title");
    const copied = paragraphSpan(doc, "Pasted three");
    // Adopt already named these paragraphs. The parser keeps the closest span, so a
    // second name that stops one character early is not the id duplicateIds counts.
    // A paste carries one name onto both; clear the old names and use the paragraph
    // span adopt writes, which is the span rangeMatches accepts after a round trip.
    const blocking = nodeRangeNamesCovering(doc, [kept, copied]);
    if (blocking.length > 0) await batchUpdate(token, fileId, blocking.map((name) => ({ deleteNamedRange: { name } })));
    // Separate writes, so a batch that keeps one range per name cannot hide the second copy.
    for (const span of [kept, copied]) {
      await batchUpdate(token, fileId, [{ createNamedRange: { name: "pg/node/copydup", range: { startIndex: span.startIndex, endIndex: span.endIndex } } }]);
    }
    doc = await fetchDocument(token, fileId);
    const claimed = duplicateIds(doc);
    assert.equal(claimed.copydup, 2, "two nodes claim the same id");
    const plan = planAdopt(doc);
    assert.deepEqual(plan.report.duplicated, [{ id: "copydup", copies: 2 }]);
    await batchUpdate(token, fileId, plan.requests);
    const settled = await fetchDocument(token, fileId);
    assert.deepEqual(duplicateIds(settled), {});
    assert.deepEqual(planAdopt(settled).requests, []);
    const all = ids(parseDocument(settled));
    assert.equal(new Set(all).size, all.length);
    assert.equal(all.filter((id) => id === "copydup").length, 1, "exactly one node keeps the id");
  });

  test("a Doc with no suggestions reports none", async () => {
    // The API cannot create suggested edits, so only the absence is checked here.
    assert.equal(countSuggestions(await fetchDocument(token, fileId)), 0);
  });
});
