import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./server.mjs";

async function postJson(base, path, body, headers = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("editor access on a production build", () => {
  let app;
  before(async () => {
    app = await startApp({ env: { PAGEFIRST_DEV_SAMPLE: "1" } });
  });
  after(async () => {
    await app?.stop();
  });

  test("an anonymous editor request goes to sign-in with a safe return link", async () => {
    for (const fileId of ["about", "notes", "doc1"]) {
      const response = await fetch(`${app.base}/edit/${fileId}`, { redirect: "manual" });
      const location = new URL(response.headers.get("location"), app.base);
      assert.equal(response.status, 307);
      assert.equal(location.pathname, "/library");
      assert.equal(location.searchParams.get("return"), `/edit/${fileId}`);
      const landing = await fetch(location);
      const html = await landing.text();
      assert.ok(html.includes('id="login"'));
      assert.ok(!html.includes('name="title"'));
      assert.ok(!html.includes('title="Page preview"'));
    }
  });

  test("unauthenticated page reads and writes return 401 with sample mode disabled", async () => {
    const headers = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
    for (const [method, path] of [
      ["GET", "/api/pages"], ["GET", "/api/pages/about"], ["GET", "/api/pages/other"],
      ["POST", "/api/pages/about/commit"], ["POST", "/api/pages/about/import"],
      ["POST", "/api/pages/about/publish"], ["DELETE", "/api/pages/about/publish"],
      ["PUT", "/api/pages/about/presentation"],
    ]) {
      const response = await fetch(`${app.base}${path}`, { method, headers, ...(method === "GET" ? {} : { body: "{}" }) });
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.deepEqual(await response.json(), { error: "Sign in to Pagefirst to continue." });
    }
  });
});

describe("page routes in sample mode", () => {
  let app;
  before(async () => {
    app = await startApp({ sample: true });
  });
  after(async () => {
    await app?.stop();
  });

  test("lists sample pages", async () => {
    const res = await fetch(`${app.base}/api/pages`);
    assert.equal(res.status, 200);
    const library = await res.json();
    assert.equal(library.sample, true);
    assert.ok(library.pages.some((page) => page.fileId === "about"));
  });

  test("reads a page, 404s an unknown one, 400s an unsafe id", async () => {
    assert.equal((await fetch(`${app.base}/api/pages/about`)).status, 200);
    assert.equal((await fetch(`${app.base}/api/pages/nope`)).status, 404);
    assert.equal((await fetch(`${app.base}/api/pages/bad%20id`)).status, 400);
  });

  test("commit rejects an unsafe id, bad JSON and malformed bodies with 400", async () => {
    const cases = [
      ["/api/pages/bad%20id/commit", { baseRevisionId: "r1", ops: [] }],
      ["/api/pages/about/commit", "{not json"],
      ["/api/pages/about/commit", []],
      ["/api/pages/about/commit", { baseRevisionId: "r1", ops: "nope" }],
      ["/api/pages/about/commit", { baseRevisionId: 1, ops: [] }],
    ];
    for (const [path, body] of cases) {
      const res = await postJson(app.base, path, body);
      assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
      assert.ok((await res.json()).error);
    }
  });

  test("commit on a stale revision is a 409 with the current page", async () => {
    const res = await postJson(app.base, "/api/pages/about/commit", { baseRevisionId: "r0", ops: [] });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.page.fileId, "about");
  });

  test("commit with an op on an unknown node is a 400", async () => {
    const current = await (await fetch(`${app.base}/api/pages/about`)).json();
    const res = await postJson(app.base, "/api/pages/about/commit", {
      baseRevisionId: current.page.revisionId,
      ops: [{ op: "replaceText", nodeId: "n_missing", text: "x" }],
    });
    assert.equal(res.status, 400);
  });

  test("commit with an unknown op is a 400", async () => {
    const current = await (await fetch(`${app.base}/api/pages/about`)).json();
    const res = await postJson(app.base, "/api/pages/about/commit", {
      baseRevisionId: current.page.revisionId,
      ops: [{ op: "dropTable" }],
    });
    assert.equal(res.status, 400);
  });

  test("a valid commit advances the revision", async () => {
    const current = await (await fetch(`${app.base}/api/pages/about`)).json();
    const res = await postJson(app.base, "/api/pages/about/commit", {
      baseRevisionId: current.page.revisionId,
      ops: [{ op: "setMetadata", key: "description", value: "Changed in a test." }],
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.notEqual(body.page.revisionId, current.page.revisionId);
    assert.equal(body.page.metadata.description, "Changed in a test.");
  });

  test("commit is rate-limited to 30 a minute per caller, with Retry-After", async () => {
    const caller = { "x-forwarded-for": "198.51.100.30" };
    const statuses = [];
    let retryAfter = null;
    for (let i = 0; i < 31; i += 1) {
      const res = await postJson(app.base, "/api/pages/about/commit", { baseRevisionId: "r0", ops: [] }, caller);
      statuses.push(res.status);
      if (res.status === 429) retryAfter = res.headers.get("retry-after");
    }
    assert.ok(statuses.slice(0, 30).every((status) => status === 409), statuses.join(","));
    assert.equal(statuses[30], 429);
    assert.ok(Number(retryAfter) >= 1 && Number(retryAfter) <= 60, `Retry-After ${retryAfter}`);
  });
});

describe("commit is refused from other sites", () => {
  let app;
  before(async () => {
    app = await startApp({ google: true });
  });
  after(async () => {
    await app?.stop();
  });

  const signedIn = "pf_access=fake-token";
  const body = JSON.stringify({ baseRevisionId: "rev-2", ops: [] });

  test("a cross-site text/plain POST is a 403 and never reaches Google", async () => {
    const res = await fetch(`${app.base}/api/pages/boom/commit`, {
      method: "POST",
      headers: {
        cookie: signedIn,
        "content-type": "text/plain",
        "sec-fetch-site": "cross-site",
        origin: "https://evil.example",
      },
      body,
    });
    // "boom" makes the fake Docs API fail with 502, so a 403 proves Google was never called.
    assert.equal(res.status, 403);
  });

  test("a POST with no Origin or Sec-Fetch-Site is a 403", async () => {
    const res = await fetch(`${app.base}/api/pages/boom/commit`, {
      method: "POST",
      headers: { cookie: signedIn, "content-type": "application/json" },
      body,
    });
    assert.equal(res.status, 403);
  });

  test("a same-origin text/plain POST is a 415", async () => {
    const res = await fetch(`${app.base}/api/pages/boom/commit`, {
      method: "POST",
      headers: { cookie: signedIn, "content-type": "text/plain", origin: app.base },
      body,
    });
    assert.equal(res.status, 415);
  });

  test("a same-origin JSON commit still works", async () => {
    const res = await postJson(app.base, "/api/pages/doc1/commit", JSON.parse(body), { cookie: signedIn, origin: app.base });
    assert.equal(res.status, 200);
  });

  test("a commit without a session is a 401", async () => {
    const res = await postJson(app.base, "/api/pages/doc1/commit", JSON.parse(body));
    assert.equal(res.status, 401);
  });

  test("logout from another site is a 403 and keeps the session", async () => {
    const res = await fetch(`${app.base}/api/auth/logout`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie: signedIn, "sec-fetch-site": "cross-site", origin: "https://evil.example" },
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.getSetCookie().length, 0);
  });
});

describe("page routes signed in to Google", () => {
  let app;
  const signedIn = { cookie: "pf_access=fake-token" };
  before(async () => {
    app = await startApp({ google: true });
  });
  after(async () => {
    await app?.stop();
  });

  test("lists Docs from Drive", async () => {
    const res = await fetch(`${app.base}/api/pages`, { headers: signedIn });
    assert.equal(res.status, 200);
    const library = await res.json();
    assert.equal(library.sample, false);
    assert.deepEqual(library.pages.map((page) => page.fileId), ["doc1"]);
  });

  test("an expired or forged session cannot list Docs", async () => {
    const res = await fetch(`${app.base}/api/pages`, { headers: { cookie: "pf_access=forged" } });
    assert.equal(res.status, 401);
    assert.doesNotMatch(await res.text(), /forged/);
  });

  test("reads a Doc and 404s a missing one", async () => {
    assert.equal((await fetch(`${app.base}/api/pages/doc1`, { headers: signedIn })).status, 200);
    assert.equal((await fetch(`${app.base}/api/pages/missing`, { headers: signedIn })).status, 404);
  });

  test("commit on a stale revision is a 409 and writes nothing", async () => {
    const res = await postJson(app.base, "/api/pages/doc1/commit", { baseRevisionId: "rev-1", ops: [] }, signedIn);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).page.revisionId, "rev-2");
  });

  test("a Docs failure is a 502 that does not leak the token", async () => {
    const res = await postJson(app.base, "/api/pages/boom/commit", { baseRevisionId: "rev-2", ops: [] }, signedIn);
    assert.equal(res.status, 502);
    const text = await res.text();
    assert.doesNotMatch(text, /fake-token/);
    assert.doesNotMatch(text, /test-client-secret/);
  });

  test("a malformed op is a 400 with a field path, never a 502 from Google", async () => {
    const res = await postJson(
      app.base,
      "/api/pages/boom/commit",
      { baseRevisionId: "rev-2", ops: [{ op: "setTag", nodeId: "n_1", tag: "script" }] },
      signedIn,
    );
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.path, "ops[0].tag");
    assert.match(body.error, /^ops\[0\]\.tag: /);
  });

  test("a body over 512 KB is a 413 before it is parsed", async () => {
    const res = await postJson(
      app.base,
      "/api/pages/boom/commit",
      { baseRevisionId: "rev-2", ops: [{ op: "replaceText", nodeId: "n_1", text: "x".repeat(600 * 1024) }] },
      signedIn,
    );
    assert.equal(res.status, 413);
  });

  test("too many ops is a 400", async () => {
    const ops = Array.from({ length: 201 }, () => ({ op: "insertSection", index: 0 }));
    const res = await postJson(app.base, "/api/pages/boom/commit", { baseRevisionId: "rev-2", ops }, signedIn);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).path, "ops");
  });

  test("an empty commit on the current revision succeeds", async () => {
    const res = await postJson(app.base, "/api/pages/doc1/commit", { baseRevisionId: "rev-2", ops: [] }, signedIn);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).sample, false);
  });
});
