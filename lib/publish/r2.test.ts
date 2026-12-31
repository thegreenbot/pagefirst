import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { deleteSitePage, hostObjectKey, metaObjectKey, putHost, putSitePage, r2Configured, removeSiteFile, siteObjectKey } from "./r2";

const realFetch = globalThis.fetch;
type Call = { method: string; url: string; headers: Headers; body: string };

function fakeR2(status = 200): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url: String(input), headers: new Headers(init?.headers), body: String(init?.body ?? "") });
    return new Response(status === 200 ? "{}" : "secret echo r2-token", { status });
  }) as typeof fetch;
  return calls;
}

function configure(): void {
  process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
  process.env.R2_BUCKET = "pagefirst-sites";
  process.env.R2_API_TOKEN = "r2-token";
}

describe("R2 publishing", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.R2_BUCKET;
    delete process.env.R2_API_TOKEN;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
  });

  test("keys stay inside the site's folder", () => {
    assert.equal(siteObjectKey("s1", "index"), "sites/s1/index.html");
    assert.equal(siteObjectKey("site_ab12", "index"), "sites/site_ab12/index.html", "ids from the sites table");
    assert.equal(siteObjectKey("s1", ""), "sites/s1/index.html");
    assert.equal(siteObjectKey("s1", "blog/post"), "sites/s1/blog/post.html");
    assert.equal(metaObjectKey("sites/s1/about.html"), "meta/sites/s1/about.html");
    assert.throws(() => metaObjectKey("hosts/example.com"), /Invalid site object key/);
    assert.throws(() => siteObjectKey("../s2", "x"), /site id/);
    assert.throws(() => siteObjectKey("s1", "../s2/x"), /page path/);
    assert.throws(() => siteObjectKey("s1", "a/%2e%2e/b"), /page path/);
    assert.equal(hostObjectKey("Alice.Sites.Example"), "hosts/alice.sites.example");
    assert.throws(() => hostObjectKey("../x"), /hostname/);
  });

  test("is off without all three variables", () => {
    assert.equal(r2Configured(), false);
    configure();
    assert.equal(r2Configured(), true);
  });

  test("writes sidecar metadata before the HTML page without cf-r2-meta-* headers", async () => {
    configure();
    const calls = fakeR2();
    const key = await putSitePage("s1", "about", "<p>hi</p>", "default-src 'none'");
    assert.equal(key, "sites/s1/about.html");
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, "PUT");
    assert.equal(calls[0]?.url, "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/pagefirst-sites/objects/meta/sites/s1/about.html");
    assert.equal(calls[0]?.headers.get("authorization"), "Bearer r2-token");
    assert.equal(calls[0]?.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(calls[0]?.headers.get("cf-r2-meta-csp"), null);
    assert.equal(calls[0]?.headers.get("cf-r2-meta-link"), null);
    assert.deepEqual(JSON.parse(calls[0]!.body), { csp: "default-src 'none'" });
    assert.equal(calls[1]?.method, "PUT");
    assert.equal(calls[1]?.url, "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/pagefirst-sites/objects/sites/s1/about.html");
    assert.equal(calls[1]?.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(calls[1]?.headers.get("cf-r2-meta-csp"), null);
    assert.equal(calls[1]?.headers.get("cf-r2-meta-link"), null);
    assert.equal(calls[1]?.body, "<p>hi</p>");
  });

  test("persists link metadata, clears stale sidecar when empty, and removes sidecars on delete", async () => {
    configure();
    const calls = fakeR2();
    const link = '</assets/pf/font.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin';
    await putSitePage("s1", "about", "<p>hi</p>", "default-src 'none'", link);
    assert.deepEqual(JSON.parse(calls[0]!.body), { csp: "default-src 'none'", link });

    calls.length = 0;
    await putSitePage("s1", "about", "<p>bare</p>", "");
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, "DELETE");
    assert.match(calls[0]?.url ?? "", /objects\/meta\/sites\/s1\/about\.html$/);
    assert.equal(calls[1]?.method, "PUT");
    assert.match(calls[1]?.url ?? "", /objects\/sites\/s1\/about\.html$/);

    calls.length = 0;
    await removeSiteFile("s1", "sites/s1/old.html");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/objects/")[1]}`).sort(), [
      "DELETE meta/sites/s1/old.html",
      "DELETE sites/s1/old.html",
    ]);

    calls.length = 0;
    await removeSiteFile("s1", "assets/pf/font.woff2");
    assert.equal(calls.length, 1);
    assert.match(calls[0]?.url ?? "", /objects\/sites\/s1\/assets\/pf\/font\.woff2$/);

    calls.length = 0;
    await removeSiteFile("s1", "about");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((c) => `${c.method} ${new URL(c.url).pathname.split("/objects/")[1]}`).sort(), [
      "DELETE meta/sites/s1/about.html",
      "DELETE sites/s1/about.html",
    ]);
  });

  test("points a host at a site, and deletes a page plus its sidecar (missing is fine)", async () => {
    configure();
    const calls = fakeR2();
    await putHost("alice.sites.example", "alice");
    assert.match(calls[0]?.url ?? "", /objects\/hosts\/alice\.sites\.example$/);
    assert.equal(calls[0]?.body, "alice");
    globalThis.fetch = realFetch;
    const missing = fakeR2(404);
    await deleteSitePage("alice", "old");
    assert.equal(missing.length, 2);
    assert.deepEqual(missing.map((c) => `${c.method} ${new URL(c.url).pathname.split("/objects/")[1]}`).sort(), [
      "DELETE meta/sites/alice/old.html",
      "DELETE sites/alice/old.html",
    ]);
  });

  test("removes a canonical host record when recorded as canonical:<siteId>", async () => {
    configure();
    const calls = fakeR2();
    await removeSiteFile("site_ab12", "canonical:site_ab12");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, "DELETE");
    assert.equal(calls[0]?.url, "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/pagefirst-sites/objects/canonical/site_ab12");
  });

  test("a failure reports the status only, never the response or token", async () => {
    configure();
    fakeR2(403);
    await assert.rejects(putSitePage("s1", "about", "x", "y"), (error: Error) => {
      assert.equal(error.message, "Publishing storage answered 403");
      return true;
    });
  });
});
