import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { exportMemoryMedia, importMemoryMedia, saveMedia, seedMemoryMedia } from "@/lib/media";
import { DEV_MOCK_SITE_ID } from "./identity";
import { devMockDocs } from "./docs";
import {
  devPersistEnabled,
  devPersistRequested,
  ensureDevPersistLoaded,
  persistStatePath,
  resetDevPersistLoadedFlag,
  runWithoutDevPersistSave,
  saveDevPersist,
  setDevPersistRoot,
  wipeDevPersist,
  wipePersistedStateFile,
} from "./persist";
import { resetDevMock } from "./reset";
import { readMemoryConfig, resetMemoryThemes, writeMemoryConfig } from "./theme-memory";

const KEYS = ["PAGEFIRST_DEV_MOCK", "PAGEFIRST_DEV_PERSIST", "NODE_ENV", "DATABASE_URL", "VERCEL", "VERCEL_ENV", "PAGEFIRST_EDITION"] as const;
const savedEnv = KEYS.map((key) => [key, process.env[key]] as const);
const temps: string[] = [];

function assignEnv(key: string, value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

function restoreEnv(): void {
  for (const [key, value] of savedEnv) assignEnv(key, value);
}

function enableMock(persist: boolean): void {
  process.env.PAGEFIRST_DEV_MOCK = "1";
  assignEnv("NODE_ENV", "development");
  if (persist) process.env.PAGEFIRST_DEV_PERSIST = "1";
  else delete process.env.PAGEFIRST_DEV_PERSIST;
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.PAGEFIRST_EDITION;
}

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "pagefirst-persist-"));
  temps.push(root);
  setDevPersistRoot(root);
  resetDevPersistLoadedFlag();
  return root;
}

afterEach(() => {
  restoreEnv();
  resetDevMock();
  seedMemoryMedia();
  setDevPersistRoot(undefined);
  resetDevPersistLoadedFlag();
  for (const root of temps.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("dev persist flags", () => {
  test("persist is off by default and needs mock mode", () => {
    restoreEnv();
    assignEnv("NODE_ENV", "development");
    delete process.env.PAGEFIRST_DEV_MOCK;
    delete process.env.PAGEFIRST_DEV_PERSIST;
    assert.equal(devPersistRequested({}), false);
    assert.equal(devPersistEnabled({ PAGEFIRST_DEV_PERSIST: "1", NODE_ENV: "development" }), false);
    assert.equal(devPersistEnabled({ PAGEFIRST_DEV_MOCK: "1", PAGEFIRST_DEV_PERSIST: "1", NODE_ENV: "development" }), true);
    assert.equal(devPersistEnabled({ PAGEFIRST_DEV_MOCK: "1", PAGEFIRST_DEV_PERSIST: "true", NODE_ENV: "development" }), true);
  });
});

describe("mock persistence", () => {
  test("without persist, a fresh process view stays clean and does not write state.json", () => {
    enableMock(false);
    const root = tempRoot();
    const docs = devMockDocs();
    docs.create("Scratch");
    saveDevPersist(root);
    assert.equal(existsSync(persistStatePath(root)), false);
    docs.reset();
    assert.equal(docs.has("missing"), false);
  });

  test("with persist, writes land in state.json and reload after a simulated restart", async () => {
    enableMock(true);
    const root = tempRoot();
    const docs = devMockDocs();
    const created = docs.create("Persisted", { id: "doc_persist_1", folders: ["folder_a"] });
    assert.equal(created.documentId, "doc_persist_1");
    writeMemoryConfig(DEV_MOCK_SITE_ID, {
      themeName: "@pagefirst/default",
      versionRange: "^0.1.0",
      tokens: { brand: "green" },
      settings: {},
      customCss: "",
      templateOverrides: {},
      locks: [],
      lock: { version: "0.1.0", integrity: "sha256-test" },
    });
    const saved = await saveMedia(new TextEncoder().encode("hello-image"), "image/png");
    saveDevPersist(root);

    const file = persistStatePath(root);
    assert.equal(existsSync(file), true);
    const raw = JSON.parse(readFileSync(file, "utf8")) as { version: number; docs: { docs: { id: string }[] }; media: { id: string }[] };
    assert.equal(raw.version, 1);
    assert.ok(raw.docs.docs.some((doc) => doc.id === "doc_persist_1"));
    assert.ok(raw.media.some((row) => row.id === saved.id));

    // Simulate a process restart: drop in-memory stores without rewriting disk.
    runWithoutDevPersistSave(() => {
      docs.reset();
      resetMemoryThemes();
      seedMemoryMedia();
    });
    assert.equal(docs.has("doc_persist_1"), false);
    assert.equal(readMemoryConfig(DEV_MOCK_SITE_ID), null);

    resetDevPersistLoadedFlag();
    ensureDevPersistLoaded(root);
    assert.equal(devMockDocs().has("doc_persist_1"), true);
    assert.equal(readMemoryConfig(DEV_MOCK_SITE_ID)?.tokens.brand, "green");
    assert.ok(exportMemoryMedia().some((row) => row.id === saved.id));
  });

  test("reset and wipe remove the state file", () => {
    enableMock(true);
    const root = tempRoot();
    devMockDocs().create("Gone", { id: "doc_to_wipe" });
    writeMemoryConfig(DEV_MOCK_SITE_ID, {
      themeName: "@pagefirst/default",
      versionRange: "^0.1.0",
      tokens: {},
      settings: {},
      customCss: "",
      templateOverrides: {},
      locks: [],
      lock: { version: "0.1.0", integrity: "sha256-test" },
    });
    assert.equal(existsSync(persistStatePath(root)), true);

    resetDevMock();
    assert.equal(existsSync(persistStatePath(root)), false);
    assert.equal(devMockDocs().has("doc_to_wipe"), false);
    assert.equal(readMemoryConfig(DEV_MOCK_SITE_ID), null);

    mkdirSync(path.join(root, ".pagefirst-dev"), { recursive: true });
    writeFileSync(persistStatePath(root), "{}\n");
    wipePersistedStateFile(root);
    assert.equal(existsSync(persistStatePath(root)), false);

    mkdirSync(path.join(root, ".pagefirst-dev"), { recursive: true });
    writeFileSync(persistStatePath(root), "{}\n");
    wipeDevPersist(root);
    assert.equal(existsSync(persistStatePath(root)), false);
  });

  test("corrupt or foreign state files are ignored", () => {
    enableMock(true);
    const root = tempRoot();
    mkdirSync(path.join(root, ".pagefirst-dev"), { recursive: true });
    writeFileSync(persistStatePath(root), "{not-json");
    resetDevPersistLoadedFlag();
    ensureDevPersistLoaded(root);
    assert.equal(devMockDocs().has("anything"), false);

    writeFileSync(persistStatePath(root), JSON.stringify({ version: 99, docs: {}, themes: {}, media: [] }));
    resetDevPersistLoadedFlag();
    ensureDevPersistLoaded(root);
    assert.equal(devMockDocs().has("anything"), false);
  });

  test("media snapshot round-trips bytes", () => {
    seedMemoryMedia();
    importMemoryMedia([
      { id: "sample-studio", mime: "image/svg+xml", bytesBase64: Buffer.from("<svg/>").toString("base64") },
      { id: "m_custom01", mime: "image/png", bytesBase64: Buffer.from([1, 2, 3]).toString("base64") },
    ]);
    const snap = exportMemoryMedia();
    assert.deepEqual(
      snap.find((row) => row.id === "m_custom01"),
      { id: "m_custom01", mime: "image/png", bytesBase64: Buffer.from([1, 2, 3]).toString("base64") },
    );
  });
});
