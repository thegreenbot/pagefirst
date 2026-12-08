import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetDevThemeCache, resolveDevTheme, selectDevThemeChoice } from "./themes";

const ON = { PAGEFIRST_DEV_MOCK: "1", NODE_ENV: "development" };

function writeTheme(dir: string, name: string, liquid = "Hello", extra: Record<string, unknown> = {}) {
  mkdirSync(path.join(dir, "layouts"), { recursive: true });
  writeFileSync(
    path.join(dir, "theme.json"),
    JSON.stringify({
      name,
      version: "1.0.0",
      engine: 1,
      templates: { page: { label: "Page" }, story: { label: "Story" } },
      blocks: {},
      ...extra,
    }),
  );
  writeFileSync(path.join(dir, "layouts", "page.liquid"), liquid);
  writeFileSync(path.join(dir, "layouts", "story.liquid"), "A story");
}

describe("dev-mock themes from disk", () => {
  test("is a no-op when dev-mock is off, and refuses a hosted flag", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const blocker = path.join(dir, "not-a-directory");
    writeFileSync(blocker, "do not read");
    try {
      assert.equal(resolveDevTheme({ name: "../etc/passwd" }, { env: {}, themesDir: blocker, cwd: dir }), null);
      assert.equal(resolveDevTheme({}, { env: { PAGEFIRST_DEV_MOCK: "0" }, themesDir: blocker }), null);
      assert.deepEqual(selectDevThemeChoice({ name: "@pagefirst/default" }, { env: {}, themesDir: blocker }), {
        ok: false,
        status: 404,
        error: "Dev-mock is off",
      });
      assert.throws(
        () => resolveDevTheme({}, { env: { PAGEFIRST_DEV_MOCK: "1", NODE_ENV: "production" }, themesDir: blocker }),
        /local development only/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("loads themes/* plus PAGEFIRST_DEV_THEME_DIR and re-reads when a file changes", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const themesDir = path.join(dir, "themes");
    const outside = path.join(dir, "outside");
    writeTheme(path.join(themesDir, "alpha"), "@test/alpha", "from disk");
    writeTheme(path.join(themesDir, "beta"), "@test/beta", "beta");
    writeTheme(outside, "@test/outside", "outside package");
    const options = { env: { ...ON, PAGEFIRST_DEV_THEME_DIR: outside }, cwd: dir, themesDir };
    try {
      resetDevThemeCache();
      const first = resolveDevTheme({ name: "alpha" }, options);
      assert.ok(first);
      assert.deepEqual(
        first.themes.map((theme) => theme.key),
        ["alpha", "beta", "external"],
      );
      assert.equal(first.themes.find((theme) => theme.key === "alpha")?.name, "@test/alpha");
      assert.equal(first.theme?.templates["layouts/page"], "from disk");
      assert.equal(first.template, "page");
      assert.equal(first.error, null);
      assert.equal(resolveDevTheme({ name: "alpha", template: "story" }, options)?.template, "story");
      assert.equal(resolveDevTheme({ name: "alpha", template: "missing" }, options)?.template, "page");
      assert.equal(resolveDevTheme({ name: "../../etc/passwd" }, options)?.activeKey, "alpha");

      const page = path.join(themesDir, "alpha", "layouts", "page.liquid");
      writeFileSync(page, "edited on disk");
      utimesSync(page, new Date("2030-01-02T00:00:00Z"), new Date("2030-01-02T00:00:00Z"));
      const second = resolveDevTheme({ name: "alpha" }, options);
      assert.ok(second);
      assert.notEqual(second.revision, first.revision);
      assert.equal(second.theme?.templates["layouts/page"], "edited on disk");
      assert.equal(resolveDevTheme({ name: "alpha" }, options)?.revision, second.revision);
    } finally {
      resetDevThemeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an outside package is listed beside themes with the same manifest name", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const themesDir = path.join(dir, "themes");
    const outside = path.join(dir, "outside");
    writeTheme(path.join(themesDir, "alpha"), "@test/alpha", "bundled");
    writeTheme(outside, "@test/alpha", "from PAGEFIRST_DEV_THEME_DIR");
    const options = { env: { ...ON, PAGEFIRST_DEV_THEME_DIR: "outside" }, cwd: dir, themesDir };
    try {
      resetDevThemeCache();
      const snapshot = resolveDevTheme({ name: "external" }, options);
      assert.deepEqual(snapshot?.themes.map((theme) => theme.key), ["alpha", "external"]);
      assert.equal(snapshot?.theme?.templates["layouts/page"], "from PAGEFIRST_DEV_THEME_DIR");
      assert.match(snapshot?.themes.find((theme) => theme.key === "external")?.name ?? "", /alpha/);
      assert.equal(resolveDevTheme({ name: "alpha" }, options)?.theme?.templates["layouts/page"], "bundled");
    } finally {
      resetDevThemeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parse and manifest errors stay on the snapshot instead of throwing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const themesDir = path.join(dir, "themes");
    const broken = path.join(themesDir, "broken");
    const engine = path.join(themesDir, "engine");
    mkdirSync(path.join(broken, "layouts"), { recursive: true });
    writeFileSync(path.join(broken, "theme.json"), "{");
    writeTheme(engine, "@test/engine");
    writeFileSync(
      path.join(engine, "theme.json"),
      JSON.stringify({ name: "@test/engine", version: "1.0.0", engine: 9, templates: { page: {} }, blocks: {} }),
    );
    const options = { env: ON, themesDir, cwd: dir };
    try {
      resetDevThemeCache();
      const parsed = resolveDevTheme({ name: "broken" }, options);
      assert.equal(parsed?.activeKey, "broken");
      assert.equal(parsed?.theme, null);
      assert.match(parsed?.error ?? "", /JSON|theme\.json|Expected/i);
      const manifest = resolveDevTheme({ name: "engine" }, options);
      assert.equal(manifest?.theme, null);
      assert.match(manifest?.error ?? "", /engine/);
    } finally {
      resetDevThemeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("submission check findings are returned with the package", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const themeDir = path.join(dir, "themes", "evil");
    writeTheme(themeDir, "@test/evil", "ok", { blocks: { demo: { label: "Demo", js: { load: "idle" } } } });
    mkdirSync(path.join(themeDir, "blocks", "demo"), { recursive: true });
    writeFileSync(path.join(themeDir, "blocks", "demo", "block.liquid"), "<div></div>");
    writeFileSync(path.join(themeDir, "blocks", "demo", "block.js"), "eval('nope')");
    const options = { env: ON, themesDir: path.join(dir, "themes"), cwd: dir };
    try {
      resetDevThemeCache();
      const snapshot = resolveDevTheme({ name: "evil" }, options);
      assert.equal(snapshot?.activeKey, "evil");
      assert.equal(snapshot?.theme?.manifest.name, "@test/evil");
      assert.match(snapshot?.error ?? "", /eval/);
    } finally {
      resetDevThemeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the banner choice never accepts a path and does not require a registry", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-dev-themes-"));
    const themesDir = path.join(dir, "themes");
    writeTheme(path.join(themesDir, "alpha"), "@test/alpha");
    const options = { env: ON, themesDir, cwd: dir };
    try {
      resetDevThemeCache();
      assert.deepEqual(selectDevThemeChoice({ name: "../outside" }, options), { ok: false, status: 400, error: "Unknown theme" });
      assert.deepEqual(selectDevThemeChoice({}, options), { ok: false, status: 400, error: "name is required" });
      const chosen = selectDevThemeChoice({ name: "alpha", template: "story" }, options);
      assert.equal(chosen.ok, true);
      if (chosen.ok) {
        assert.equal(chosen.snapshot.activeKey, "alpha");
        assert.equal(chosen.snapshot.template, "story");
        assert.equal(chosen.snapshot.theme?.templates["layouts/story"], "A story");
      }
    } finally {
      resetDevThemeCache();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the repository themes load when dev-mock is on", () => {
    resetDevThemeCache();
    const snapshot = resolveDevTheme({}, { env: ON });
    assert.ok(snapshot);
    assert.equal(snapshot.activeKey, "default");
    assert.equal(snapshot.theme?.manifest.name, "@pagefirst/default");
    assert.equal(snapshot.error, null);
    assert.ok(snapshot.themes.some((theme) => theme.key === "editorial"));
    resetDevThemeCache();
  });
});
