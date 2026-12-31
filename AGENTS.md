# Agent notes

- Work on `feature/*` branches, one small PR per issue into `develop`. See CONTRIBUTING.md for git flow.
- Run `npx tsc --noEmit`, `npx eslint lib app` and `npm test` before pushing.
- For UI iteration use `npm run dev:mock` (no credentials; `/dev` panel and seed library). Use a Vercel PR preview (`[preview]` on the newest commit) for the final end-to-end check against a deployed environment. See README “Local development”.

## Vercel previews are off by default

Vercel Hobby allows 100 deployments a day, so builds are opt-in (`scripts/vercel-ignore.sh`):

- `main` always builds the production site.
- Pushes to `develop`, `feature/*` and any branch without an open PR never build.
- A PR preview builds only when the latest commit message contains `[preview]`, for example `git commit --allow-empty -m "Preview [preview]"` after the PR exists. The tag must be on the newest commit; a later commit without it is skipped.
- CI (`ci`, `integration`) runs on every code PR regardless.
- Merge to `main` as batched `release/vX.Y.Z` PRs, not one merge per feature.

To see a PR preview, open the PR and push a commit whose message contains `[preview]`. Do not do this on every push.

## CI minutes

Actions bill per job, rounded up to the minute. The full rules are under "CI minutes" in CONTRIBUTING.md. For agents:

- Run `npm run ci` locally, then push once. Every push to a PR starts a new run and cancels the previous one.
- Required checks: `ci`, `integration`, `dependency-review`, `gitleaks`, `analyze (javascript-typescript)`, `pr-source`. Add a step to `ci` rather than a new per-tool job.
- Lighthouse runs on a PR only if it touches themes or rendering code, or has the `lighthouse` label.
- Docs-only PRs skip the heavy jobs by design. Drafts still run CI.
- Changing a required check name needs a ruleset update on main and develop. Gate with job-level or step-level `if`, never workflow-level `paths`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
