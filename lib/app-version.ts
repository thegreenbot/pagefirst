import packageJson from "@/package.json";

export type AppVersion = {
  /** Semver from package.json (release branch / deploy pin). */
  version: string;
  /** Short git SHA when the host provides one (Vercel / Actions). */
  commit: string | null;
  /** Human label, e.g. "v0.5.0" or "v0.5.0 · a1b2c3d". */
  label: string;
};

function shortCommit(sha: string | undefined): string | null {
  if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return sha.slice(0, 7).toLowerCase();
}

/** App version for footers and support. Safe to call from server components. */
export function getAppVersion(): AppVersion {
  const version = typeof packageJson.version === "string" ? packageJson.version : "0.0.0";
  const commit =
    shortCommit(process.env.VERCEL_GIT_COMMIT_SHA) ??
    shortCommit(process.env.GITHUB_SHA) ??
    shortCommit(process.env.CF_PAGES_COMMIT_SHA) ??
    null;
  return {
    version,
    commit,
    label: commit ? `v${version} · ${commit}` : `v${version}`,
  };
}
