import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { GET as getBatches } from "@/app/api/dev/batches/route";
import { POST as postDrift } from "@/app/api/dev/drift/route";
import { GET as getPanel } from "@/app/api/dev/panel/route";
import { POST as postReset } from "@/app/api/dev/reset/route";
import { POST as postSim } from "@/app/api/dev/sim/route";
import { POST as postSuggest } from "@/app/api/dev/suggest/route";
import { commit, createPage, getPage, type ServiceContext } from "@/lib/service";
import { toServiceError } from "@/lib/service/upstream";
import { DevBanner } from "@/components/dev-banner";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { devMockDocs } from "./docs";
import { DEFAULT_DEV_SIM } from "./mock-docs";
import { parseSimPatch, panelSnapshot } from "./panel";
import { resetDevMock } from "./reset";
import { googleSource } from "@/lib/testing/source";

const KEYS = ["PAGEFIRST_DEV_MOCK", "NODE_ENV", "VERCEL", "VERCEL_ENV", "PAGEFIRST_EDITION"] as const;

function assignEnv(key: string, value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[key];
  else env[key] = value;
}

function enableMock() {
  process.env.PAGEFIRST_DEV_MOCK = "1";
  assignEnv("NODE_ENV", "development");
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.PAGEFIRST_EDITION;
}

describe("dev panel parsers", () => {
  test("parseSimPatch accepts faults and rejects bad values", () => {
    assert.deepEqual(parseSimPatch({ httpStatus: 429, slowMs: 10, batchFailAfter: 2 }), {
      ok: true,
      patch: { httpStatus: 429, slowMs: 10, batchFailAfter: 2 },
    });
    assert.equal(parseSimPatch({ httpStatus: 418 }).ok, false);
    assert.equal(parseSimPatch(null).ok, false);
  });
});

describe("dev panel routes when mock is off", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key];
    delete process.env.PAGEFIRST_DEV_MOCK;
  });
  afterEach(() => {
    for (const key of KEYS) assignEnv(key, saved[key]);
  });

  test("every /api/dev panel route is 404", async () => {
    const urls = [
      getPanel(new Request("http://127.0.0.1/api/dev/panel")),
      getBatches(new Request("http://127.0.0.1/api/dev/batches")),
      postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: "{}" })),
      postDrift(new Request("http://127.0.0.1/api/dev/drift", { method: "POST", body: '{"fileId":"x"}' })),
      postSuggest(new Request("http://127.0.0.1/api/dev/suggest", { method: "POST", body: '{"fileId":"x"}' })),
    ];
    for (const pending of urls) {
      const response = await pending;
      assert.equal(response.status, 404);
    }
  });
});

describe("dev panel when mock is on", () => {
  const saved: Record<string, string | undefined> = {};
  let ctx: ServiceContext;

  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key];
    enableMock();
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    resetDevMock();
    ctx = { actor: { sub: "dev", client: "ui" }, source: googleSource("token", devMockDocs().client()), requestId: "r" };
  });
  afterEach(() => {
    resetDevMock();
    for (const key of KEYS) assignEnv(key, saved[key]);
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  test("sim knobs force Google errors through toServiceError, slow delay, and mid-batch partial apply", async () => {
    const created = await createPage(ctx, "Panel");
    const fileId = created.page.fileId;
    const client = devMockDocs().client();

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ httpStatus: 401 }) }));
    try {
      await client.fetchDocument("t", fileId);
      assert.fail("expected 401");
    } catch (err) {
      assert.match(String(err), /Simulated Google 401/);
      assert.equal(toServiceError(err, "x", (t) => t).code, "forbidden");
    }

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ httpStatus: 429 }) }));
    try {
      await client.listDocuments("t");
      assert.fail("expected 429");
    } catch (err) {
      assert.equal(toServiceError(err, "x", (t) => t).code, "upstream_quota");
    }

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ httpStatus: 404 }) }));
    try {
      await client.fetchDocument("t", fileId);
      assert.fail("expected 404");
    } catch (err) {
      assert.equal(toServiceError(err, "x", (t) => t).code, "not_found");
    }

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ httpStatus: 403 }) }));
    try {
      await client.createDocument("t", "Nope");
      assert.fail("expected 403");
    } catch (err) {
      assert.equal(toServiceError(err, "x", (t) => t).code, "forbidden");
    }

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ httpStatus: null, slowMs: 40 }) }));
    const started = Date.now();
    await client.fetchDocument("t", fileId);
    assert.ok(Date.now() - started >= 35);

    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ slowMs: 0, batchFailAfter: 1 }) }));
    const before = (await client.fetchDocument("t", fileId)).revisionId;
    await assert.rejects(
      () =>
        client.batchUpdate("t", fileId, [
          { insertText: { text: "kept", location: { index: 1 } } },
          { insertText: { text: "lost", location: { index: 1 } } },
        ]),
      /Simulated batchUpdate failure after 1/,
    );
    const after = await client.fetchDocument("t", fileId);
    assert.notEqual(after.revisionId, before);
    assert.match(JSON.stringify(after.body), /kept/);
    assert.equal(JSON.stringify(after.body).includes("lost"), false);
    assert.equal(devMockDocs().log.at(-1)?.failed, true);
    assert.equal(devMockDocs().log.at(-1)?.applied, 1);
  });

  test("drift and suggest routes bump revision and pending suggestions; panel lists batches", async () => {
    const created = await createPage(ctx, "Notes");
    const page = created.page;
    const drift = await postDrift(
      new Request("http://127.0.0.1/api/dev/drift", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileId: page.fileId }),
      }),
    );
    assert.equal(drift.status, 200);
    const stale = await commit(ctx, page.fileId, page.revisionId, []);
    assert.equal(stale.ok, false);
    assert.equal(stale.ok === false && stale.code, "conflict");

    const suggest = await postSuggest(
      new Request("http://127.0.0.1/api/dev/suggest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileId: page.fileId }),
      }),
    );
    assert.equal(suggest.status, 200);
    assert.equal((await getPage(ctx, page.fileId))?.pendingSuggestions, 1);

    await clientWrite(page.fileId);
    const panel = await getPanel(new Request("http://127.0.0.1/api/dev/panel"));
    assert.equal(panel.status, 200);
    const body = (await panel.json()) as ReturnType<typeof panelSnapshot>;
    assert.ok(body.docs.some((doc) => doc.id === page.fileId));
    assert.ok(body.batches.length >= 1);

    const batches = await getBatches(new Request("http://127.0.0.1/api/dev/batches?limit=5"));
    assert.equal(batches.status, 200);
    assert.ok(((await batches.json()) as { batches: unknown[] }).batches.length >= 1);

    const reset = await postReset(
      new NextRequest("http://127.0.0.1:3847/api/dev/reset?format=json", {
        method: "POST",
        headers: { host: "127.0.0.1:3847", accept: "application/json" },
      }),
    );
    assert.equal(reset.status, 200);
    const after = (await reset.json()) as ReturnType<typeof panelSnapshot>;
    assert.deepEqual(after.sim, DEFAULT_DEV_SIM);
    // Reset reloads the seed library (#264); created Docs and batch logs are gone.
    assert.ok(after.docs.length >= 15, `expected seed library after reset, got ${after.docs.length}`);
    assert.equal(after.docs.some((doc) => doc.id === page.fileId), false);
    assert.equal(after.batches.length, 0);
  });

  test("the banner links to the panel", () => {
    const html = renderToStaticMarkup(createElement(DevBanner));
    assert.match(html, /href="\/dev"/);
    assert.match(html, /Dev panel/);
  });

  async function clientWrite(fileId: string) {
    await postSim(new Request("http://127.0.0.1/api/dev/sim", { method: "POST", body: JSON.stringify({ clear: true }) }));
    await devMockDocs().client().batchUpdate("t", fileId, [{ insertText: { text: "x", location: { index: 1 } } }]);
  }
});
