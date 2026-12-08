#!/usr/bin/env node
/**
 * Local dev-mock runner (#260, #268). Sets PAGEFIRST_DEV_MOCK and forwards to
 * `next dev`. Pass `--reset` to delete `.pagefirst-dev/state.json` before boot.
 */
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const reset = args.includes("--reset");
const forwarded = args.filter((arg) => arg !== "--reset");

if (reset) {
  const dir = path.join(root, ".pagefirst-dev");
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

const env = { ...process.env, PAGEFIRST_DEV_MOCK: "1" };
const child = spawn(
  "npx",
  ["next", "dev", "--turbopack", "-p", "3847", "-H", "127.0.0.1", ...forwarded],
  { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" },
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
