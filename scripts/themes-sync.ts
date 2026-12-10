/**
 * First-party themes live in their own repositories. The app keeps a
 * read-only copy under themes/, pinned to a commit in themes.lock.json, so
 * rendering, the bundled fallback theme, fixtures and tests need no network.
 *
 *   npx tsx scripts/themes-sync.ts --check        # themes/ matches the lock (offline, used by CI)
 *   npx tsx scripts/themes-sync.ts                # re-fetch every pinned commit into themes/
 *   npx tsx scripts/themes-sync.ts <dir> [sha]    # move one theme's pin to sha (default: the repo's main), then sync
 *
 * The copy excludes repository files that are not part of the theme package.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

type Pin = { repository: string; commit: string; integrity: string };
type Lock = { themes: Record<string, Pin> };

const root = process.cwd();
const lockPath = path.join(root, "themes.lock.json");
const EXCLUDED = new Set([".git", ".github", ".pagefirst-ref", "README.md", "LICENSE"]);

/** sha256 over every file's relative path and bytes, in path order. */
export function treeIntegrity(dir: string): string {
  const hash = createHash("sha256");
  const walk = (sub: string) => {
    const entries = readdirSync(path.join(dir, sub), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (!sub && EXCLUDED.has(entry.name)) continue;
      if (entry.isDirectory()) walk(rel);
      else hash.update(`${rel}\0`).update(readFileSync(path.join(dir, rel))).update("\0");
    }
  };
  walk("");
  return `sha256-${hash.digest("base64")}`;
}

function readLock(): Lock {
  return JSON.parse(readFileSync(lockPath, "utf8")) as Lock;
}

function fetchCommit(repository: string, ref: string | null, into: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: into, stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
  git("init", "-q");
  git("remote", "add", "origin", `https://github.com/${repository}.git`);
  git("fetch", "-q", "origin", ref ?? "main");
  git("checkout", "-q", "FETCH_HEAD");
  return git("rev-parse", "HEAD");
}

function sync(dir: string, pin: Pin, update: boolean, sha?: string): Pin {
  const tmp = mkdtempSync(path.join(tmpdir(), "theme-"));
  try {
    const head = fetchCommit(pin.repository, sha ?? (update ? null : pin.commit), tmp);
    if (!update && head !== pin.commit) throw new Error(`${dir}: fetched ${head}, but the lock pins ${pin.commit}`);
    const integrity = treeIntegrity(tmp);
    const target = path.join(root, "themes", dir);
    rmSync(target, { recursive: true, force: true });
    cpSync(tmp, target, { recursive: true, filter: (src) => !EXCLUDED.has(path.relative(tmp, src).split(path.sep)[0] ?? "") });
    return { repository: pin.repository, commit: head, integrity };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const [first, second] = process.argv.slice(2);
  const lock = readLock();
  const dirs = Object.keys(lock.themes);
  if (first === "--check") {
    let bad = 0;
    for (const dir of dirs) {
      const target = path.join(root, "themes", dir);
      const actual = existsSync(target) ? treeIntegrity(target) : "missing";
      if (actual !== lock.themes[dir]!.integrity) {
        console.error(`themes/${dir} does not match themes.lock.json. Change themes in ${lock.themes[dir]!.repository}, then run: npx tsx scripts/themes-sync.ts ${dir}`);
        bad++;
      }
    }
    for (const entry of readdirSync(path.join(root, "themes"), { withFileTypes: true })) {
      if (entry.isDirectory() && !lock.themes[entry.name]) {
        console.error(`themes/${entry.name} has no entry in themes.lock.json`);
        bad++;
      }
    }
    process.exit(bad ? 1 : 0);
  }
  if (first && !lock.themes[first]) throw new Error(`${first} is not in themes.lock.json`);
  for (const dir of first ? [first] : dirs) {
    const update = Boolean(first);
    lock.themes[dir] = sync(dir, lock.themes[dir]!, update, update ? second : undefined);
    console.log(`${dir} -> ${lock.themes[dir]!.commit}`);
  }
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}

if (process.argv[1]?.endsWith("themes-sync.ts")) main();
