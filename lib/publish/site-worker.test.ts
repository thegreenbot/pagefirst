import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { cacheControl, candidateKeys, createSiteCache, DEFAULT_SITE_CSP, extractValidatedMetaCsp, handleSiteRequest, RECORD_TTL_MS, type R2BucketLike, type R2ObjectBody, type SiteWorkerEnv } from "./site-worker";

function bucket(files: Record<string, { body: string; type?: string; csp?: string }>): R2BucketLike & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async get(key: string) {
      reads.push(key);
      const file = files[key];
      if (!file) return null;
      const object: R2ObjectBody = {
        body: new Response(file.body).body,
        httpEtag: `"etag-${key}"`,
        httpMetadata: file.type ? { contentType: file.type } : undefined,
        customMetadata: file.csp ? { csp: file.csp } : undefined,
        text: async () => file.body,
      };
      return object;
    },
  };
}

const files = {
  "hosts/alice.sites.example": { body: "alice" },
  "hosts/bob.sites.example": { body: "bob" },
  "hosts/evil.sites.example": { body: "../alice" },
  "sites/alice/index.html": { body: "alice home", type: "text/html; charset=utf-8", csp: "default-src 'none'" },
  "sites/alice/about.html": { body: "alice about", type: "text/html; charset=utf-8" },
  "sites/alice/blog/index.html": { body: "alice blog", type: "text/html; charset=utf-8" },
  "sites/bob/about.html": { body: "bob about", type: "text/html; charset=utf-8" },
};

// Alice has an active custom domain: her pagefirst address redirects to it.
const withDomain = {
  ...files,
  "hosts/www.alice.test-domain.com": { body: "alice" },
  "canonical/alice": { body: "www.alice.test-domain.com" },
};

const get = (env: SiteWorkerEnv, url: string, init?: RequestInit) => handleSiteRequest(new Request(url, init), env);

describe("site worker", () => {
  test("serves each site's own page for the same path", async () => {
    const env = { SITES: bucket(files) };
    assert.equal(await (await get(env, "https://alice.sites.example/about")).text(), "alice about");
    assert.equal(await (await get(env, "https://bob.sites.example/about")).text(), "bob about");
    assert.equal(await (await get(env, "https://alice.sites.example/")).text(), "alice home");
    assert.equal(await (await get(env, "https://alice.sites.example/blog")).text(), "alice blog");
  });

  test("sends the stored CSP, or the default, plus frame-ancestors and nosniff", async () => {
    const env = { SITES: bucket(files) };
    const home = await get(env, "https://alice.sites.example/");
    assert.equal(home.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    const about = await get(env, "https://alice.sites.example/about");
    assert.equal(about.headers.get("content-security-policy"), `${DEFAULT_SITE_CSP}; frame-ancestors 'none'`);
  });

  test("never reads outside the site's folder", async () => {
    const env = { SITES: bucket(files) };
    for (const path of ["/../bob/about", "/%2e%2e/bob/about", "/..%2fbob%2fabout", "/a%5c..%5cb", "/.env"]) {
      const res = await get(env, `https://alice.sites.example${path}`);
      assert.equal(res.status, 404, path);
    }
    assert.ok(env.SITES.reads.every((key) => key.startsWith("hosts/") || key === "canonical/alice" || key === "blocked/alice" || key === "throttled/alice" || key.startsWith("sites/alice/")), env.SITES.reads.join());
    assert.equal((await get(env, "https://evil.sites.example/about")).status, 404, "a malformed host record is ignored");
  });

  test("404s an unknown host and refuses writes", async () => {
    const env = { SITES: bucket(files) };
    assert.equal((await get(env, "https://nobody.sites.example/")).status, 404);
    const post = await get(env, "https://alice.sites.example/about", { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");
  });

  test("answers HEAD without a body and If-None-Match with 304", async () => {
    const env = { SITES: bucket(files) };
    const head = await get(env, "https://alice.sites.example/about", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    const cached = await get(env, "https://alice.sites.example/about", { headers: { "if-none-match": '"etag-sites/alice/about.html"' } });
    assert.equal(cached.status, 304);
  });

  test("content-addressed assets are immutable; pages revalidate quickly", () => {
    assert.equal(cacheControl("about.html"), "public, max-age=60");
    assert.equal(cacheControl("assets/img/0123456789abcdef-480.avif"), "public, max-age=31536000, immutable");
    assert.equal(cacheControl("assets/pf/0123456789abcdef.css"), "public, max-age=31536000, immutable");
    assert.equal(cacheControl("favicon.ico"), "public, max-age=3600");
  });

  test("maps paths to keys", () => {
    assert.deepEqual(candidateKeys("/"), ["index.html"]);
    assert.deepEqual(candidateKeys("/a/b"), ["a/b.html", "a/b/index.html"]);
    assert.deepEqual(candidateKeys("/img/logo.png"), ["img/logo.png"]);
    assert.equal(candidateKeys("/a/../b"), null);
    assert.equal(candidateKeys("/%E0%A4%A"), null);
  });

  test("a site's pagefirst address redirects to its custom domain, keeping path and query", async () => {
    const env = { SITES: bucket(withDomain) };
    const response = await get(env, "https://alice.sites.example/blog/post?ref=x");
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("location"), "https://www.alice.test-domain.com/blog/post?ref=x");
  });

  test("the custom host itself serves the site, in any letter case", async () => {
    const env = { SITES: bucket(withDomain) };
    const response = await get(env, "https://WWW.Alice.Test-Domain.com/about");
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "alice about");
    assert.match(response.headers.get("strict-transport-security") ?? "", /max-age/);
  });

  test("an unknown or removed custom host is a 404, and a site without a custom domain does not redirect", async () => {
    const env = { SITES: bucket(withDomain) };
    assert.equal((await get(env, "https://www.gone.test-domain.com/")).status, 404);
    assert.equal((await get(env, "https://bob.sites.example/about")).status, 200);
  });

  test("a malformed canonical record is ignored rather than followed", async () => {
    const env = { SITES: bucket({ ...files, "canonical/alice": { body: "evil.com/path" } }) };
    assert.equal((await get(env, "https://alice.sites.example/")).status, 200);
  });

  describe("edge cache", () => {
    /** An in-memory stand-in for the Workers Cache API: GET by URL, stores whole responses. */
    function pagesCache() {
      const store = new Map<string, Response>();
      return {
        store,
        async match(request: Request) {
          return store.get(request.url)?.clone();
        },
        async put(request: Request, response: Response) {
          store.set(request.url, response.clone());
        },
      };
    }
    const cached = () => {
      const clock = { now: 1_000_000 };
      const pages = pagesCache();
      const cache = { ...createSiteCache(pages), now: () => clock.now };
      return { clock, pages, cache };
    };
    const getC = (env: { SITES: R2BucketLike }, cache: ReturnType<typeof createSiteCache>, url: string, init?: RequestInit) =>
      handleSiteRequest(new Request(url, init), env, undefined, cache);

    test("a repeat view costs no R2 reads", async () => {
      const env = { SITES: bucket(withDomain) };
      const { cache } = cached();
      assert.equal(await (await getC(env, cache, "https://www.alice.test-domain.com/about")).text(), "alice about");
      const reads = env.SITES.reads.length;
      assert.equal(reads, 6, "host, canonical, blocked, throttled, file, meta");
      for (let i = 0; i < 5; i++) assert.equal(await (await getC(env, cache, "https://www.alice.test-domain.com/about")).text(), "alice about");
      assert.equal(env.SITES.reads.length, reads);
    });

    test("HEAD and If-None-Match on a cache miss succeed without throwing and populate the cache", async () => {
      const env = { SITES: bucket(files) };
      const { cache } = cached();
      const head = await getC(env, cache, "https://alice.sites.example/", { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");
      assert.equal(head.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
      assert.equal(head.headers.get("etag"), '"etag-sites/alice/index.html"');
      assert.equal(head.headers.get("cache-control"), "public, max-age=60");
      const readsAfterHead = env.SITES.reads.length;
      const body = await getC(env, cache, "https://alice.sites.example/");
      assert.equal(body.status, 200);
      assert.equal(await body.text(), "alice home");
      assert.equal(env.SITES.reads.length, readsAfterHead, "GET after cache-miss HEAD hits the cache");

      const { cache: freshCache } = cached();
      const notModified = await getC(env, freshCache, "https://alice.sites.example/", {
        headers: { "if-none-match": '"etag-sites/alice/index.html"' },
      });
      assert.equal(notModified.status, 304);
      assert.equal(await notModified.text(), "");
      const readsAfter304 = env.SITES.reads.length;
      assert.equal(await (await getC(env, freshCache, "https://alice.sites.example/")).text(), "alice home");
      assert.equal(env.SITES.reads.length, readsAfter304, "GET after cache-miss 304 hits the cache");
    });

    test("cached answers keep headers, HEAD and 304 behaviour", async () => {
      const env = { SITES: bucket(files) };
      const { cache } = cached();
      await getC(env, cache, "https://alice.sites.example/");
      const head = await getC(env, cache, "https://alice.sites.example/", { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");
      assert.equal(head.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
      const again = await getC(env, cache, "https://alice.sites.example/", { headers: { "if-none-match": '"etag-sites/alice/index.html"' } });
      assert.equal(again.status, 304);
    });

    test("serves CSP and Link from meta/ sidecar and blocks direct /meta/ access", async () => {
      const sidecarCsp = "default-src 'none'; script-src 'none'; style-src 'sha256-XRHAQCzNv2/Zw/e1mgnOklR7WU/9nqy4jv0kkNG7T2Y='; img-src 'self' https: data:; font-src 'self'; base-uri 'none'; form-action 'none'";
      const preload = '</assets/pf/502d634cd2c7ffcd.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin';
      const env = {
        SITES: bucket({
          ...files,
          "sites/alice/styled.html": { body: "<!DOCTYPE html><html><head></head><body>ok</body></html>", type: "text/html; charset=utf-8" },
          "meta/sites/alice/styled.html": { body: JSON.stringify({ csp: sidecarCsp, link: preload }), type: "application/json; charset=utf-8" },
        }),
      };
      const res = await get(env, "https://alice.sites.example/styled");
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-security-policy"), `${sidecarCsp}; frame-ancestors 'none'`);
      assert.equal(res.headers.get("link"), preload);
      assert.equal((await get(env, "https://alice.sites.example/meta/sites/alice/styled.html")).status, 404);
    });

    test("falls back to strictly validated meta CSP and font preloads for legacy HTML objects", async () => {
      const metaCsp = "default-src 'none'; script-src 'none'; style-src 'sha256-XRHAQCzNv2/Zw/e1mgnOklR7WU/9nqy4jv0kkNG7T2Y=' 'sha256-KeGr9UvYiZ+vEz5ltb+Wn9jOYNlVR5t/Ma0cGyvNtO4='; img-src 'self' https: data:; font-src 'self'; base-uri 'none'; form-action 'none'";
      const legacyHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${metaCsp}">
<link rel="preload" href="/assets/pf/502d634cd2c7ffcd.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/pf/502d634cd2c7ffcd.woff2" as="font" type="font/woff2" crossorigin>
</head>
<body><main><p>hi</p></main></body>
</html>`;
      const env = {
        SITES: bucket({
          ...files,
          "sites/alice/legacy.html": { body: legacyHtml, type: "text/html; charset=utf-8" },
          "sites/alice/unsafe.html": {
            body: `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body>bad</body></html>`,
            type: "text/html; charset=utf-8",
          },
        }),
      };
      const { cache } = cached();
      const res = await getC(env, cache, "https://alice.sites.example/legacy");
      assert.equal(res.status, 200);
      assert.equal(await res.text(), legacyHtml);
      assert.equal(res.headers.get("content-security-policy"), `${metaCsp}; frame-ancestors 'none'`);
      assert.equal(res.headers.get("link"), '</assets/pf/502d634cd2c7ffcd.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin');

      const unsafe = await getC(env, cache, "https://alice.sites.example/unsafe");
      assert.equal(unsafe.headers.get("content-security-policy"), `${DEFAULT_SITE_CSP}; frame-ancestors 'none'`);

      assert.equal(
        extractValidatedMetaCsp(`<head><meta content="default-src 'none'; script-src 'none'; style-src *; base-uri 'none'; form-action 'none'" http-equiv="Content-Security-Policy"></head>`),
        null,
      );
      assert.equal(
        extractValidatedMetaCsp(`<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"></head>`),
        null,
      );
      assert.equal(
        extractValidatedMetaCsp(`<head><meta http-equiv="Content-Security-Policy" content="script-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'"></head>`),
        null,
      );
      const validWithIslands = "default-src 'none'; script-src 'self' 'sha256-XRHAQCzNv2/Zw/e1mgnOklR7WU/9nqy4jv0kkNG7T2Y='; style-src 'self' 'sha256-KeGr9UvYiZ+vEz5ltb+Wn9jOYNlVR5t/Ma0cGyvNtO4='; img-src 'self' https: data:; connect-src https://beacon.example.com; frame-src https://embed.example.com; font-src 'self'; base-uri 'none'; form-action 'none'";
      assert.equal(
        extractValidatedMetaCsp(`<head><meta http-equiv="Content-Security-Policy" content="${validWithIslands}"></head>`),
        validWithIslands,
      );
    });

    test("a missing path is remembered briefly instead of re-read", async () => {
      const env = { SITES: bucket(files) };
      const { cache } = cached();
      assert.equal((await getC(env, cache, "https://alice.sites.example/nope")).status, 404);
      const reads = env.SITES.reads.length;
      assert.equal((await getC(env, cache, "https://alice.sites.example/nope")).status, 404);
      assert.equal(env.SITES.reads.length, reads);
    });

    test("an unknown host is remembered, then looked up again after the record expires", async () => {
      const env = { SITES: bucket(files) };
      const { cache, clock } = cached();
      assert.equal((await getC(env, cache, "https://nobody.sites.example/")).status, 404);
      await getC(env, cache, "https://nobody.sites.example/");
      assert.equal(env.SITES.reads.length, 1);
      clock.now += RECORD_TTL_MS + 1;
      await getC(env, cache, "https://nobody.sites.example/");
      assert.equal(env.SITES.reads.length, 2);
    });

    test("one site's cached page is never served for another site's host", async () => {
      const env = { SITES: bucket(files) };
      const { cache } = cached();
      await getC(env, cache, "https://alice.sites.example/about");
      assert.equal(await (await getC(env, cache, "https://bob.sites.example/about")).text(), "bob about");
    });
  });

  describe("kill switch", () => {
    const blocked = { ...files, "blocked/alice": { body: "spam" } };
    test("a blocked site serves a 403 and no file, even from cache", async () => {
      const env = { SITES: bucket(files) };
      const clock = { now: 1_000_000 };
      const pages = new Map<string, Response>();
      const cache = {
        ...createSiteCache({
          async match(r: Request) {
            return pages.get(r.url)?.clone();
          },
          async put(r: Request, res: Response) {
            pages.set(r.url, res.clone());
          },
        }),
        now: () => clock.now,
      };
      const run = () => handleSiteRequest(new Request("https://alice.sites.example/about"), env, undefined, cache);
      assert.equal((await run()).status, 200);
      // The admin blocks the site; once the record expires the cached page stops being served.
      (env.SITES as unknown as { get: R2BucketLike["get"] }).get = bucket(blocked).get;
      clock.now += RECORD_TTL_MS + 1;
      const response = await run();
      assert.equal(response.status, 403);
      assert.equal(await response.text(), "This site has been disabled.");
      assert.equal(response.headers.get("cache-control"), "no-store");
    });

    test("only the blocked site is affected, on every host that points at it", async () => {
      const env = { SITES: bucket({ ...blocked, "hosts/www.alice.test-domain.com": { body: "alice" } }) };
      assert.equal((await get(env, "https://alice.sites.example/")).status, 403);
      assert.equal((await get(env, "https://www.alice.test-domain.com/")).status, 403);
      assert.equal((await get(env, "https://bob.sites.example/about")).status, 200);
    });
  });

  describe("request ceiling", () => {
    test("a throttled site answers 503 with Retry-After and reads no file", async () => {
      const env = { SITES: bucket({ ...files, "throttled/alice": { body: "over" } }) };
      const response = await get(env, "https://alice.sites.example/about");
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("retry-after"), "3600");
      assert.ok(env.SITES.reads.every((key) => !key.startsWith("sites/")));
      assert.equal((await get(env, "https://bob.sites.example/about")).status, 200);
    });

    test("a block outranks a throttle", async () => {
      const env = { SITES: bucket({ ...files, "throttled/alice": { body: "over" }, "blocked/alice": { body: "spam" } }) };
      assert.equal((await get(env, "https://alice.sites.example/")).status, 403);
    });

    test("the burst guard answers 429 per site and is optional", async () => {
      const seen: string[] = [];
      const guard = (success: boolean) => ({ limit: async ({ key }: { key: string }) => (seen.push(key), { success }) });
      const base = { SITES: bucket(files) };
      assert.equal((await get({ ...base, BURST: guard(false) }, "https://alice.sites.example/")).status, 429);
      assert.deepEqual(seen, ["alice"]);
      assert.equal((await get({ ...base, BURST: guard(true) }, "https://alice.sites.example/")).status, 200);
      assert.equal((await get(base, "https://alice.sites.example/")).status, 200);
    });
  });
});
