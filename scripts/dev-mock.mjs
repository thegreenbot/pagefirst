// Starts the Next dev server with PAGEFIRST_DEV_MOCK=1.
// npm scripts on Windows run through cmd.exe, which rejects the Unix `VAR=value command` form.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));

const child = spawn(
  process.execPath,
  [nextBin, "dev", "--turbopack", "-p", "3847", "-H", "127.0.0.1"],
  {
    stdio: "inherit",
    env: { ...process.env, PAGEFIRST_DEV_MOCK: "1" },
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
  process.exit(signal ? 1 : code ?? 1);
});
