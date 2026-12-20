import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { checkMutation, isJsonContentType, isJsonRoute, sameOrigin } from "./csrf";

const COMMIT = "/api/pages/doc1/commit";

function request(method: string, headers: Record<string, string>, body?: string): Request {
  return new Request(`https://app.example${COMMIT}`, { method, headers, body });
}

describe("sameOrigin", () => {
  const saved = process.env.APP_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
  });

  test("accepts Origin matching APP_URL when the proxy rewrote the host", () => {
    process.env.APP_URL = "https://pages.example/";
    const req = new Request("http://internal:3847/api/x", { method: "POST", headers: { origin: "https://pages.example" } });
    assert.equal(sameOrigin(req), true);
    const evil = new Request("http://internal:3847/api/x", { method: "POST", headers: { origin: "https://evil.example" } });
    assert.equal(sameOrigin(evil), false);
  });

  test("ignores a malformed APP_URL and a malformed Origin", () => {
    process.env.APP_URL = "not a url";
    assert.equal(sameOrigin(request("POST", { origin: "https://evil.example" })), false);
    assert.equal(sameOrigin(request("POST", { origin: "::::" })), false);
  });
});

describe("checkMutation", () => {
  test("lets safe methods through without any headers", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      assert.deepEqual(checkMutation(request(method, {}), COMMIT), { ok: true });
    }
  });

  test("refuses a cross-site text/plain POST to commit with 403", () => {
    const verdict = checkMutation(
      request("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.example", "content-type": "text/plain" }, "{}"),
      COMMIT,
    );
    assert.equal(verdict.ok, false);
    assert.equal(!verdict.ok && verdict.status, 403);
  });

  test("refuses a POST that carries no origin signal at all", () => {
    const verdict = checkMutation(request("POST", { "content-type": "application/json" }, "{}"), COMMIT);
    assert.equal(!verdict.ok && verdict.status, 403);
  });

  test("refuses a same-origin non-JSON body on a JSON route with 415", () => {
    const verdict = checkMutation(
      request("POST", { "sec-fetch-site": "same-origin", "content-type": "text/plain" }, "{}"),
      COMMIT,
    );
    assert.equal(!verdict.ok && verdict.status, 415);
  });

  test("accepts a same-origin JSON commit, and an empty-bodied publish", () => {
    assert.deepEqual(
      checkMutation(request("POST", { "sec-fetch-site": "same-origin", "content-type": "application/json; charset=utf-8" }, "{}"), COMMIT),
      { ok: true },
    );
    assert.deepEqual(
      checkMutation(request("POST", { "sec-fetch-site": "same-origin" }), "/api/pages/doc1/publish"),
      { ok: true },
    );
  });

  test("does not demand JSON from form routes such as logout and media", () => {
    const form = request("POST", { origin: "https://app.example", "content-type": "application/x-www-form-urlencoded" }, "a=b");
    assert.deepEqual(checkMutation(form, "/api/auth/logout"), { ok: true });
    assert.deepEqual(checkMutation(form, "/api/media"), { ok: true });
  });
});

describe("route helpers", () => {
  test("isJsonRoute matches only commit and publish", () => {
    assert.equal(isJsonRoute("/api/pages/a/commit"), true);
    assert.equal(isJsonRoute("/api/pages/a/publish"), true);
    assert.equal(isJsonRoute("/api/media"), false);
    assert.equal(isJsonRoute("/api/pages/a/commit/extra"), false);
  });

  test("isJsonContentType ignores parameters and case", () => {
    assert.equal(isJsonContentType("Application/JSON; charset=utf-8"), true);
    assert.equal(isJsonContentType("text/plain"), false);
    assert.equal(isJsonContentType(null), false);
  });
});

describe("bearer-token routes", () => {
  const upload = (headers: Record<string, string>) =>
    new Request("https://app.example/api/registry/versions", { method: "POST", headers, body: "{}" });

  test("the registry upload needs no Origin, since it reads no cookie", () => {
    assert.deepEqual(checkMutation(upload({ "content-type": "application/json" }), "/api/registry/versions"), { ok: true });
  });

  test("it must still be JSON", () => {
    assert.equal(checkMutation(upload({ "content-type": "text/plain" }), "/api/registry/versions").ok, false);
  });

  test("other routes still need a same-origin request", () => {
    assert.equal(checkMutation(upload({ "content-type": "application/json" }), "/api/registry/versions/x").ok, false);
  });
});


describe("API key routes (#36)", () => {
  const post = (path: string, headers: Record<string, string>) =>
    new Request(`https://app.example${path}`, { method: "POST", headers, body: "{}" });

  test("/api/mcp is bearer-only JSON like /api/v1", () => {
    assert.deepEqual(checkMutation(post("/api/mcp", { "content-type": "application/json" }), "/api/mcp"), { ok: true });
    assert.equal(checkMutation(post("/api/mcp", { "content-type": "text/plain" }), "/api/mcp").ok, false);
  });

  test("/api/v1 reads no cookie, so it needs no Origin but must be JSON", () => {
    assert.deepEqual(checkMutation(post("/api/v1/pages", { "content-type": "application/json" }), "/api/v1/pages"), { ok: true });
    assert.equal(checkMutation(post("/api/v1/pages", { "content-type": "text/plain" }), "/api/v1/pages").ok, false);
  });

  test("creating a key is cookie-authenticated, so a cross-site post is refused", () => {
    const verdict = checkMutation(post("/api/keys", { "content-type": "application/json", "sec-fetch-site": "cross-site" }), "/api/keys");
    assert.equal(verdict.ok, false);
    assert.deepEqual(
      checkMutation(post("/api/keys", { "content-type": "application/json", "sec-fetch-site": "same-origin" }), "/api/keys"),
      { ok: true },
    );
  });
});

describe("OAuth endpoints (#36)", () => {
  const post = (path: string, headers: Record<string, string>) =>
    new Request(`https://app.example${path}`, { method: "POST", headers, body: "x=1" });

  test("token and revoke take form bodies with no Origin", () => {
    assert.deepEqual(checkMutation(post("/api/oauth/token", { "content-type": "application/x-www-form-urlencoded" }), "/api/oauth/token"), { ok: true });
    assert.deepEqual(checkMutation(post("/api/oauth/revoke", { "content-type": "application/x-www-form-urlencoded" }), "/api/oauth/revoke"), { ok: true });
  });

  test("registration needs no Origin but must be JSON", () => {
    assert.equal(checkMutation(post("/api/oauth/register", { "content-type": "text/plain" }), "/api/oauth/register").ok, false);
    assert.deepEqual(checkMutation(post("/api/oauth/register", { "content-type": "application/json" }), "/api/oauth/register"), { ok: true });
  });
});

describe("billing routes", () => {
  const post = (path: string, headers: Record<string, string>) => new Request(`https://app.example${path}`, { method: "POST", headers, body: "{}" });

  test("the Stripe webhook needs no Origin, since its signature authenticates it", () => {
    assert.deepEqual(checkMutation(post("/api/billing/webhook", { "content-type": "application/json" }), "/api/billing/webhook"), { ok: true });
  });

  test("checkout and portal are cookie routes: same-origin JSON only", () => {
    assert.equal(checkMutation(post("/api/billing/checkout", { "content-type": "application/json" }), "/api/billing/checkout").ok, false);
    assert.equal(checkMutation(post("/api/billing/portal", { "content-type": "application/json", "sec-fetch-site": "same-origin" }), "/api/billing/portal").ok, true);
    assert.equal(checkMutation(post("/api/billing/portal", { "content-type": "text/plain", "sec-fetch-site": "same-origin" }), "/api/billing/portal").ok, false);
  });
});

describe("scim and enterprise admin routes", () => {
  const post = (path: string, headers: Record<string, string>) => new Request(`https://app.example${path}`, { method: "POST", headers, body: "{}" });

  test("SCIM is bearer-only: no Origin needed, application/scim+json and application/json both accepted", () => {
    assert.deepEqual(checkMutation(post("/api/scim/v2/Users", { "content-type": "application/scim+json" }), "/api/scim/v2/Users"), { ok: true });
    assert.deepEqual(checkMutation(post("/api/scim/v2/Groups/admin", { "content-type": "application/json; charset=utf-8" }), "/api/scim/v2/Groups/admin"), { ok: true });
    assert.equal(checkMutation(post("/api/scim/v2/Users", { "content-type": "text/plain" }), "/api/scim/v2/Users").ok, false);
  });

  test("token and domain admin routes are cookie routes: same-origin JSON only", () => {
    const path = "/api/orgs/org_1/scim-tokens";
    assert.equal(checkMutation(post(path, { "content-type": "application/json" }), path).ok, false);
    assert.equal(checkMutation(post(path, { "content-type": "application/json", "sec-fetch-site": "same-origin" }), path).ok, true);
    assert.equal(checkMutation(post(path, { "content-type": "text/plain", "sec-fetch-site": "same-origin" }), path).ok, false);
  });
});

describe("speed beacon collector (#70)", () => {
  test("takes a cross-site text/plain post, and only the collector does", () => {
    const post = (path: string) => new Request(`https://app.example${path}`, { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", origin: "https://site.pagefirst.io", "sec-fetch-site": "cross-site" }, body: "{}" });
    assert.deepEqual(checkMutation(post("/api/vitals"), "/api/vitals"), { ok: true });
    assert.equal(checkMutation(post("/api/site/speed"), "/api/site/speed").ok, false);
  });
});

describe("admin routes (#390)", () => {
  test("require same-origin JSON when sending a body and allow bodyless DELETE", () => {
    const owner = "/api/admin/sites/s1/owner";
    const members = "/api/admin/sites/s1/members";
    const removeMember = "/api/admin/sites/s1/members/sub1";
    const req = (method: string, path: string, headers: Record<string, string>, body?: string) =>
      new Request(`https://app.example${path}`, { method, headers, body });

    assert.equal(checkMutation(req("PATCH", owner, { "content-type": "application/json", "sec-fetch-site": "same-origin" }, "{}"), owner).ok, true);
    assert.equal(checkMutation(req("PATCH", owner, { "content-type": "text/plain", "sec-fetch-site": "same-origin" }, "{}"), owner).ok, false);
    assert.equal(checkMutation(req("PATCH", owner, { "content-type": "application/json", "sec-fetch-site": "cross-site" }, "{}"), owner).ok, false);

    assert.equal(checkMutation(req("POST", members, { "content-type": "application/json", "sec-fetch-site": "same-origin" }, "{}"), members).ok, true);
    assert.equal(checkMutation(req("POST", members, { "content-type": "text/plain", "sec-fetch-site": "same-origin" }, "{}"), members).ok, false);

    assert.deepEqual(checkMutation(req("DELETE", removeMember, { "sec-fetch-site": "same-origin" }), removeMember), { ok: true });
    assert.equal(checkMutation(req("DELETE", removeMember, { "sec-fetch-site": "cross-site" }), removeMember).ok, false);

    // Next.js proxy attaches a clonableBody stream even on bodyless DELETE requests.
    const proxiedDelete = new Request(`https://app.example${removeMember}`, {
      method: "DELETE",
      headers: { "sec-fetch-site": "same-origin" },
      body: new ReadableStream({ start: (c) => c.close() }),
      duplex: "half",
    } as RequestInit);
    assert.deepEqual(checkMutation(proxiedDelete, removeMember), { ok: true });

    assert.equal(
      checkMutation(req("POST", members, { "sec-fetch-site": "same-origin", "content-length": "2" }), members).ok,
      false,
    );
    assert.equal(
      checkMutation(req("POST", members, { "sec-fetch-site": "same-origin", "transfer-encoding": "chunked" }), members).ok,
      false,
    );
  });
});
