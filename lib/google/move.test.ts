import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { moveFile } from "./docs";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("moveFile adds the new folder and removes the old parents in one PATCH", async () => {
  const calls: { url: string; method: string }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    return url.includes("fields=parents") ? Response.json({ parents: ["oldFolder123456"] }) : Response.json({ id: "f" });
  }) as typeof fetch;
  await moveFile("tok", "file1234567890", "newFolder123456");
  const patch = calls.find((call) => call.method === "PATCH")!;
  assert.match(patch.url, /addParents=newFolder123456/);
  assert.match(patch.url, /removeParents=oldFolder123456/);
});

test("moveFile does nothing when the Doc is already only in that folder", async () => {
  const methods: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    return Response.json({ parents: ["sameFolder123456"] });
  }) as typeof fetch;
  await moveFile("tok", "file1234567890", "sameFolder123456");
  assert.deepEqual(methods, ["GET"]);
});

test("moveFile refuses a malformed folder id before any request", async () => {
  globalThis.fetch = (async () => {
    throw new Error("no request expected");
  }) as typeof fetch;
  await assert.rejects(moveFile("tok", "file1234567890", "x' or 'a'='a"), /Invalid folder/);
});
