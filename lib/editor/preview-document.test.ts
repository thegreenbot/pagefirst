import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { aboutFixture } from "@/lib/page/fixture";
import { renderPage } from "@/lib/theme/engine";
import { getDefaultTheme } from "@/lib/theme/package";
import { BRIDGE_SOURCE, PREVIEW_SANDBOX, deferMedia, isMediaPath, parseFromPreview, previewCsp, previewDocument, themeSignalHtml } from "./preview-document";

describe("preview document", () => {
  const edit = renderPage(aboutFixture(), getDefaultTheme(), { mode: "edit" }).html;
  const doc = previewDocument(edit, "abc123");

  test("the frame never gets the app's origin", () => {
    assert.equal(PREVIEW_SANDBOX.split(/\s+/).includes("allow-same-origin"), false);
    assert.ok(PREVIEW_SANDBOX.includes("allow-scripts"));
  });

  test("adds a CSP and a bridge script carrying the editor page's nonce", () => {
    assert.ok(doc.includes(`<meta http-equiv="Content-Security-Policy" content="${previewCsp("abc123")}">`));
    assert.match(previewCsp("abc123"), /script-src 'nonce-abc123'/);
    assert.doesNotMatch(previewCsp("abc123"), /unsafe-eval|'self'.*script/);
    assert.equal((doc.match(/<script nonce="abc123">/g) ?? []).length, 1);
    assert.ok(doc.indexOf("<script nonce") < doc.indexOf("</body>"));
  });

  test("keeps the theme's markup and defers media to the bridge", () => {
    assert.ok(doc.includes('<div class="hero" data-pf-id='));
    assert.doesNotMatch(doc, /\ssrc="\/api\/media\//);
    assert.ok(doc.includes('data-pf-src="/api/media/sample-studio"'));
    assert.equal(deferMedia('<img src="https://x.example/a.png">'), '<img src="https://x.example/a.png">');
  });

  test("a hostile nonce cannot break out of the attribute", () => {
    const hostile = previewDocument(edit, `"><script>alert(1)</script>`);
    assert.equal(hostile.includes(`"><script>alert(1)`), false);
  });

  test("a theme-changed signal shows parse errors inline and escapes them", () => {
    assert.match(BRIDGE_SOURCE, /data\.type === "theme"/);
    const error = themeSignalHtml("<p>Hi</p>", "theme.json: <script>alert(1)</script>");
    assert.match(error, /role="alert"/);
    assert.match(error, /data-pf-theme-error/);
    assert.match(error, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.equal(error.includes("<script>alert(1)"), false);
    assert.doesNotMatch(error, /<p>Hi<\/p>/);
    const noted = themeSignalHtml("<html><body><p>Hi</p></body></html>", null, "blocks/demo/block.js: eval() is not allowed (no-eval)");
    assert.match(noted, /data-pf-theme-error/);
    assert.match(noted, /eval\(\) is not allowed/);
    assert.match(noted, /<p>Hi<\/p>/);
    assert.equal(themeSignalHtml("<p>Hi</p>", null), deferMedia("<p>Hi</p>"));
  });

  test("wraps a fragment without head or body", () => {
    const fragment = previewDocument("<p>x</p>", "n");
    assert.ok(fragment.startsWith("<meta"));
    assert.ok(fragment.endsWith("</script>"));
  });
});

describe("messages from the preview", () => {
  test("accepts well-formed messages", () => {
    assert.deepEqual(parseFromPreview({ pf: 1, type: "ready" }), { pf: 1, type: "ready" });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "select", id: "n_1" }), { pf: 1, type: "select", id: "n_1" });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "text", id: "n_1", text: "Hi" }), { pf: 1, type: "text", id: "n_1", text: "Hi", marks: [] });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "height", height: 1e9 }), { pf: 1, type: "height", height: 100_000 });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "image", src: "/api/media/m_1" }), { pf: 1, type: "image", src: "/api/media/m_1" });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "shortcut", cmd: "link" }), { pf: 1, type: "shortcut", cmd: "link" });
    assert.deepEqual(parseFromPreview({ pf: 1, type: "navigate", href: "/about" }), { pf: 1, type: "navigate", href: "/about" });
    assert.equal(parseFromPreview({ pf: 1, type: "navigate", href: "" }), null);
    assert.equal(parseFromPreview({ pf: 1, type: "navigate", href: "x".repeat(2001) }), null);
  });

  test("rejects anything else", () => {
    for (const data of [
      null,
      "ready",
      { type: "ready" },
      { pf: 1, type: "nope" },
      { pf: 1, type: "select", id: 3 },
      { pf: 1, type: "select", id: "x".repeat(201) },
      { pf: 1, type: "text", id: "n", text: "x".repeat(20_001) },
      { pf: 1, type: "height", height: Number.NaN },
      { pf: 1, type: "image", src: "https://evil.example/x" },
      { pf: 1, type: "image", src: "/api/media/../auth/logout" },
      { pf: 1, type: "image", src: "/api/pages/about" },
    ]) {
      assert.equal(parseFromPreview(data), null, JSON.stringify(data));
    }
    assert.equal(isMediaPath("/api/media/ok_id-1"), true);
  });
});

describe("layout messages", () => {
  const rect = { id: "a", top: 1, bottom: 2, left: 3, right: 4 };

  test("accepts well-formed boxes", () => {
    assert.deepEqual(parseFromPreview({ pf: 1, type: "layout", rects: [rect] }), { pf: 1, type: "layout", rects: [rect] });
  });

  test("rejects malformed or oversized reports", () => {
    assert.equal(parseFromPreview({ pf: 1, type: "layout", rects: "x" }), null);
    assert.equal(parseFromPreview({ pf: 1, type: "layout", rects: [{ ...rect, top: Number.NaN }] }), null);
    assert.equal(parseFromPreview({ pf: 1, type: "layout", rects: [{ ...rect, id: "" }] }), null);
    assert.equal(parseFromPreview({ pf: 1, type: "layout", rects: new Array(3001).fill(rect) }), null);
  });
});

test("pointer messages carry a height or null, with optional x", () => {
  assert.deepEqual(parseFromPreview({ pf: 1, type: "pointer", y: 12 }), { pf: 1, type: "pointer", y: 12 });
  assert.deepEqual(parseFromPreview({ pf: 1, type: "pointer", y: 12, x: 48 }), { pf: 1, type: "pointer", y: 12, x: 48 });
  assert.deepEqual(parseFromPreview({ pf: 1, type: "pointer", y: null }), { pf: 1, type: "pointer", y: null });
  assert.equal(parseFromPreview({ pf: 1, type: "pointer", y: "9" }), null);
  assert.equal(parseFromPreview({ pf: 1, type: "pointer", y: 12, x: "bad" }), null);
});

test("hover messages carry a node id or null", () => {
  assert.deepEqual(parseFromPreview({ pf: 1, type: "hover", id: "p_1" }), { pf: 1, type: "hover", id: "p_1" });
  assert.deepEqual(parseFromPreview({ pf: 1, type: "hover", id: null }), { pf: 1, type: "hover", id: null });
  assert.equal(parseFromPreview({ pf: 1, type: "hover", id: "" }), null);
  assert.equal(parseFromPreview({ pf: 1, type: "hover", id: "x".repeat(201) }), null);
  assert.equal(parseFromPreview({ pf: 1, type: "hover", id: 123 }), null);
});

test("the bridge script is valid JavaScript", async () => {
  const { Script } = await import("node:vm");
  const { BRIDGE_SOURCE } = await import("./preview-document");
  assert.doesNotThrow(() => new Script(BRIDGE_SOURCE));
});

test("the bridge handles Mod+B/I/K formatting shortcuts and atomic/organism hover outlines", () => {
  assert.match(BRIDGE_SOURCE, /key === "b"/);
  assert.match(BRIDGE_SOURCE, /key === "i"/);
  assert.match(BRIDGE_SOURCE, /key === "k"/);
  assert.match(BRIDGE_SOURCE, /type: "shortcut"/);
  assert.match(BRIDGE_SOURCE, /data-pf-hover-container/);
  assert.match(BRIDGE_SOURCE, /data-pf-ancestor/);
  const rendered = previewDocument('<div class="section"><p data-pf-id="n">x</p></div>', "n");
  assert.match(rendered, /\.section > \[data-pf-id\]:hover/);
  assert.match(rendered, /\[data-pf-hover\]/);
  assert.match(rendered, /\[data-pf-hover-container\]/);
  assert.match(rendered, /\[data-pf-ancestor\]/);
});

test("selection messages are checked and links sanitized", () => {
  const base = { pf: 1, type: "selection", id: "n", top: 1, bottom: 2, left: 3, right: 4, collapsed: false, bold: true, italic: false };
  assert.deepEqual(parseFromPreview({ ...base, link: "https://x.example" }), { ...base, link: "https://x.example" });
  assert.equal((parseFromPreview({ ...base, link: "javascript:x" }) as { link: unknown }).link, null);
  assert.equal(parseFromPreview({ ...base, top: "1", link: null }), null);
  assert.equal((parseFromPreview({ pf: 1, type: "selection", id: null }) as { id: unknown }).id, null);
});
