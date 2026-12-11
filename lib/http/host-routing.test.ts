import assert from "node:assert/strict";
import test from "node:test";
import { decideHostRoute } from "./host-routing";
import { canonicalUrl, editorEntryUrl, marketingOrigin, surfaceForHostname } from "./hosts";

const SPLIT = {
  APP_URL: "https://app.pagefirst.io",
  MARKETING_URL: "https://pagefirst.io",
};

function route(hostname: string, pathname: string, search = "", env: Record<string, string> = {}, origin?: string) {
  const requestOrigin = origin ?? `https://${hostname}`;
  return decideHostRoute({ hostname, pathname, search, requestOrigin, env });
}

test("the hosted app host implies the apex when MARKETING_URL is unset", () => {
  assert.equal(marketingOrigin({ APP_URL: "https://app.pagefirst.io" }), "https://pagefirst.io");
  assert.equal(marketingOrigin({ APP_URL: "https://pages.acme.example" }), null);
  assert.equal(marketingOrigin({ APP_URL: "https://app.pagefirst.io/", MARKETING_URL: "https://www.example.com" }), "https://www.example.com");
  assert.equal(canonicalUrl("/pricing", { APP_URL: "https://pages.acme.example" }), "https://pages.acme.example/pricing");
  assert.equal(canonicalUrl("/", {}), "https://pagefirst.io/");
});

test("localhost and vercel previews stay one host even when the split is configured", () => {
  assert.equal(surfaceForHostname("127.0.0.1", SPLIT), "unified");
  assert.equal(surfaceForHostname("localhost", SPLIT), "unified");
  assert.equal(surfaceForHostname("pagefirst-git-feature-team.vercel.app", SPLIT), "unified");
  const home = route("127.0.0.1", "/", "", SPLIT, "http://127.0.0.1:3847");
  assert.deepEqual(home, { kind: "continue", surface: "unified", robots: false });
  const editor = route("127.0.0.1", "/edit/about", "", SPLIT, "http://127.0.0.1:3847");
  assert.deepEqual(editor, { kind: "continue", surface: "unified", robots: true });
  const oauth = route("127.0.0.1", "/", "?google=error", SPLIT, "http://127.0.0.1:3847");
  assert.deepEqual(oauth, { kind: "redirect", location: "http://127.0.0.1:3847/library?google=error", status: 308 });
});

test("the apex serves marketing and sends the editor to the app host", () => {
  assert.deepEqual(route("pagefirst.io", "/", "", SPLIT), { kind: "continue", surface: "marketing", robots: false });
  assert.deepEqual(route("pagefirst.io", "/pricing", "", SPLIT), { kind: "continue", surface: "marketing", robots: false });
  assert.deepEqual(route("pagefirst.io", "/docs", "", SPLIT), { kind: "continue", surface: "marketing", robots: false });
  assert.deepEqual(route("pagefirst.io", "/privacy", "", SPLIT), { kind: "continue", surface: "marketing", robots: false });
  assert.deepEqual(route("pagefirst.io", "/terms", "", SPLIT), { kind: "continue", surface: "marketing", robots: false });
  assert.deepEqual(route("pagefirst.io", "/edit/about", "?x=1", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/edit/about?x=1",
    status: 308,
  });
  assert.deepEqual(route("pagefirst.io", "/api/auth/callback", "", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/api/auth/callback",
    status: 308,
  });
  assert.deepEqual(route("pagefirst.io", "/library", "", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/",
    status: 308,
  });
  assert.deepEqual(route("pagefirst.io", "/", "?google=error", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/?google=error",
    status: 308,
  });
  assert.deepEqual(route("www.pagefirst.io", "/pricing", "", SPLIT), {
    kind: "redirect",
    location: "https://pagefirst.io/pricing",
    status: 308,
  });
  assert.deepEqual(route("www.pagefirst.io", "/orgs", "", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/orgs",
    status: 308,
  });
});

test("the app host serves the editor and sends marketing paths to the apex", () => {
  assert.deepEqual(route("app.pagefirst.io", "/", "", SPLIT), { kind: "continue", surface: "app", robots: true });
  assert.deepEqual(route("app.pagefirst.io", "/edit/about", "", SPLIT), { kind: "continue", surface: "app", robots: true });
  assert.deepEqual(route("app.pagefirst.io", "/api/mcp", "", SPLIT), { kind: "continue", surface: "app", robots: true });
  assert.deepEqual(route("app.pagefirst.io", "/published/about", "", SPLIT), { kind: "continue", surface: "app", robots: true });
  assert.deepEqual(route("app.pagefirst.io", "/plan", "", SPLIT), { kind: "continue", surface: "app", robots: true });
  assert.deepEqual(route("app.pagefirst.io", "/library", "?google=unconfigured", SPLIT), {
    kind: "redirect",
    location: "https://app.pagefirst.io/?google=unconfigured",
    status: 308,
  });
  for (const path of ["/pricing", "/docs", "/privacy", "/terms"]) {
    assert.deepEqual(route("app.pagefirst.io", path, "", SPLIT), {
      kind: "redirect",
      location: `https://pagefirst.io${path}`,
      status: 308,
    }, path);
  }
});

test("without a split, one origin serves both and does not redirect across hosts", () => {
  const env = { APP_URL: "https://pages.acme.example" };
  assert.equal(surfaceForHostname("pages.acme.example", env), "unified");
  assert.deepEqual(route("pages.acme.example", "/edit/about", "", env), {
    kind: "continue",
    surface: "unified",
    robots: true,
  });
  assert.deepEqual(route("pages.acme.example", "/pricing", "", env), {
    kind: "continue",
    surface: "unified",
    robots: false,
  });
});

test("oauth failures land on the editor entry for that origin", () => {
  assert.equal(editorEntryUrl("http://127.0.0.1:3847", "unconfigured").href, "http://127.0.0.1:3847/library?google=unconfigured");
  assert.equal(editorEntryUrl("https://app.pagefirst.io", "error", SPLIT).href, "https://app.pagefirst.io/?google=error");
  assert.equal(editorEntryUrl("https://pagefirst-git-x.vercel.app").pathname, "/library");
});
