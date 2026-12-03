/**
 * Live themes for dev-mock (#266). While PAGEFIRST_DEV_MOCK is on, the editor
 * reads `themes/*` (and an optional PAGEFIRST_DEV_THEME_DIR) from disk on each
 * request. A change is an mtime or size change, so the next read sees the save
 * without a restart and without the registry or a paid plan.
 *
 * When dev-mock is off this module does not touch the filesystem.
 */

import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { devMockEnabled } from "./mode";
import type { DevThemeSeed, DevThemeSnapshot, DevThemeSummary } from "./theme-types";
import { describeFindings, checkTheme } from "@/lib/theme/checks";
import type { ThemePackage } from "@/lib/theme/package";
import { loadThemeFromDir } from "@/lib/theme/package";
import { DEFAULT_THEME_NAME } from "@/lib/theme/registry";

type Env = Readonly<Record<string, string | undefined>>;

export type DevThemeOptions = {
  env?: Env;
  cwd?: string;
  /** Overrides `themes/` (tests). */
  themesDir?: string;
};

export const DEV_THEME_COOKIE = "pf_dev_theme";
export const DEV_TEMPLATE_COOKIE = "pf_dev_template";

const KEY_MAX = 120;
const TEMPLATE_MAX = 40;

type LoadedTheme = {
  id: string;
  key: string;
  theme: ThemePackage | null;
  error: string | null;
};

type CacheEntry = { filesHash: string; loaded: LoadedTheme[] };

const cache = new Map<string, CacheEntry>();

/** Drops the mtime cache. Tests use this; a request never needs to. */
export function resetDevThemeCache(): void {
  cache.clear();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clean(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

/** Hash of each file's path, mtime and size. Content is read only when this changes. */
function signatureOf(dir: string): string {
  const hash = createHash("sha256");
  const walk = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch (error) {
      hash.update(`!${rel}:${error instanceof Error ? error.message : "unreadable"}\n`);
      return;
    }
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) {
        try {
          const st = statSync(path.join(dir, child));
          hash.update(`${child}\0${st.mtimeMs}\0${st.size}\n`);
        } catch (error) {
          hash.update(`${child}!${error instanceof Error ? error.message : "unreadable"}\n`);
        }
      }
    }
  };
  walk("");
  return hash.digest("hex");
}

function scrub(message: string, dir: string, id: string): string {
  return message.split(dir).join(id);
}

function loadDir(id: string, dir: string): LoadedTheme {
  try {
    const theme = loadThemeFromDir(dir);
    const findings = checkTheme(theme);
    return { id, key: id, theme, error: findings.length ? describeFindings(findings) : null };
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : "Theme failed to load";
    // The key is the directory, not the manifest name, so a parse error stays
    // on the theme the author was editing instead of falling back to default.
    return { id, key: id, theme: null, error: scrub(message, dir, id) };
  }
}

function rootsFor(options: DevThemeOptions, env: Env): { id: string; dir: string }[] {
  const cwd = options.cwd ?? process.cwd();
  const themesDir = options.themesDir ?? path.join(cwd, "themes");
  const roots: { id: string; dir: string }[] = [];
  try {
    for (const entry of readdirSync(themesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) roots.push({ id: entry.name, dir: path.join(themesDir, entry.name) });
    }
  } catch {
    // The folder itself is reported as a broken theme so the preview can show why.
    roots.push({ id: "themes", dir: themesDir });
  }
  roots.sort((a, b) => a.id.localeCompare(b.id));
  const external = env.PAGEFIRST_DEV_THEME_DIR?.trim();
  if (external) {
    const dir = path.resolve(cwd, external);
    if (!roots.some((root) => path.resolve(root.dir) === dir)) {
      const id = roots.some((root) => root.id === "external") ? "dev-theme-dir" : "external";
      roots.push({ id, dir });
    }
  }
  return roots;
}

function loadAll(roots: { id: string; dir: string }[]): { filesHash: string; loaded: LoadedTheme[] } {
  const filesHash = roots.map((root) => `${root.id}:${root.dir}:${signatureOf(root.dir)}`).join("|");
  const key = roots.map((root) => root.dir).join("|");
  const hit = cache.get(key);
  if (hit && hit.filesHash === filesHash) return { filesHash, loaded: hit.loaded };
  const loaded = roots.map((root) => loadDir(root.id, root.dir)).sort((a, b) => a.key.localeCompare(b.key));
  cache.set(key, { filesHash, loaded });
  return { filesHash, loaded };
}

function nameCounts(loaded: LoadedTheme[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const theme of loaded) {
    const label = theme.theme?.manifest.name ?? theme.id;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return counts;
}

function summaryOf(loaded: LoadedTheme, names: Map<string, number>): DevThemeSummary {
  const label = loaded.theme?.manifest.name ?? loaded.id;
  const templates = loaded.theme
    ? Object.entries(loaded.theme.manifest.templates)
        .map(([name, template]) => ({ name, label: template.label || name }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  return {
    key: loaded.key,
    name: (names.get(label) ?? 0) > 1 ? `${label} (${loaded.id})` : label,
    version: loaded.theme?.manifest.version ?? null,
    templates,
    error: loaded.error,
  };
}

function pickTemplate(theme: ThemePackage | null, requested: string | null): string {
  const templates = theme?.manifest.templates;
  if (templates && requested && Object.hasOwn(templates, requested)) return requested;
  if (templates && Object.hasOwn(templates, "page")) return "page";
  const first = templates ? Object.keys(templates).sort()[0] : undefined;
  return first ?? "page";
}

function snapshotFrom(loaded: LoadedTheme[], filesHash: string, selection: { name?: string | null; template?: string | null }): DevThemeSnapshot {
  const requested = clean(selection.name, KEY_MAX);
  const active =
    (requested ? loaded.find((theme) => theme.key === requested) : undefined) ??
    loaded.find((theme) => theme.id === "default" || theme.theme?.manifest.name === DEFAULT_THEME_NAME) ??
    loaded[0] ??
    null;
  const counts = nameCounts(loaded);
  const template = pickTemplate(active?.theme ?? null, clean(selection.template, TEMPLATE_MAX));
  const revision = createHash("sha256")
    .update(`${filesHash}\n${active?.key ?? ""}\n${template}`)
    .digest("hex")
    .slice(0, 16);
  if (!active) {
    return { revision, themes: [], activeKey: null, template, error: "No themes found", theme: null };
  }
  return {
    revision,
    themes: loaded.map((theme) => summaryOf(theme, counts)),
    activeKey: active.key,
    template,
    error: active.error,
    theme: active.theme,
  };
}

/**
 * Themes on disk for the current selection. Null when dev-mock is off
 * (the caller keeps the packaged theme). Throws when the flag is set in a
 * hosted environment, same as devMockEnabled.
 */
export function resolveDevTheme(
  selection: { name?: string | null; template?: string | null } = {},
  options: DevThemeOptions = {},
): DevThemeSnapshot | null {
  const env = options.env ?? process.env;
  if (!devMockEnabled(env)) return null;
  const { filesHash, loaded } = loadAll(rootsFor(options, env));
  return snapshotFrom(loaded, filesHash, selection);
}

export type DevThemeChoice =
  | { ok: true; snapshot: DevThemeSnapshot }
  | { ok: false; status: 400 | 404; error: string };

/** The banner's theme and template choice. Unknown names are refused; nothing is written to the registry. */
export function selectDevThemeChoice(body: unknown, options: DevThemeOptions = {}): DevThemeChoice {
  const current = resolveDevTheme({}, options);
  if (!current) return { ok: false, status: 404, error: "Dev-mock is off" };
  if (!isRecord(body) || typeof body.name !== "string" || !clean(body.name, KEY_MAX)) {
    return { ok: false, status: 400, error: "name is required" };
  }
  const name = clean(body.name, KEY_MAX)!;
  if (!current.themes.some((theme) => theme.key === name)) return { ok: false, status: 400, error: "Unknown theme" };
  const template = typeof body.template === "string" ? body.template : null;
  const next = resolveDevTheme({ name, template }, options);
  if (!next) return { ok: false, status: 404, error: "Dev-mock is off" };
  return { ok: true, snapshot: next };
}

/** The editor page's prop: the package stays on the theme prop when it loaded. */
export function devThemeSeed(snapshot: DevThemeSnapshot): DevThemeSeed {
  const { theme, ...rest } = snapshot;
  return { ...rest, loaded: theme !== null };
}
