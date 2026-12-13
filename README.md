# Page-first editor

Edit a page, commit it to a Google Doc, and publish a static snapshot.

## Local development

No Google, database, R2, or billing credentials are required for UI work. Prefer the mock runtime:

```bash
npm install
npm run dev:mock
```

That runs [`scripts/dev-mock.mjs`](scripts/dev-mock.mjs), which sets `PAGEFIRST_DEV_MOCK=1` and starts Next.js on [http://127.0.0.1:3847](http://127.0.0.1:3847). Local dev is one origin: [http://127.0.0.1:3847/](http://127.0.0.1:3847/) is the **published marketing tenant** (home, pricing, docs as Page First pages served through the site-worker path), and [http://127.0.0.1:3847/library](http://127.0.0.1:3847/library) is the page library. A banner marks the session as a local mock; the library lists the marketing pages plus seeded Docs (bundled theme fixtures for `default` and `editorial`, plus edge cases such as columns, images, long text, empty, many sections, RTL, marks/links, pending suggestions, and drift). Open [http://127.0.0.1:3847/dev](http://127.0.0.1:3847/dev) for the mock-only fault panel.

```bash
npm run dev:mock -- --reset   # delete .pagefirst-dev/ before boot (clears persisted mock state)
```

### Mock flags

| Variable | Effect |
| --- | --- |
| `PAGEFIRST_DEV_MOCK` | Set to `1` by `npm run dev:mock`. Enables the in-memory Google Docs mock, seed library, live theme reload, and `/dev`. Forbidden when `NODE_ENV=production`, on Vercel, or when `PAGEFIRST_EDITION=hosted`. |
| `PAGEFIRST_DEV_PERSIST=1` | Round-trip mock Docs, site theme config, and media through `.pagefirst-dev/state.json` (off by default; each start is clean). Example: `PAGEFIRST_DEV_PERSIST=1 npm run dev:mock`. |
| `PAGEFIRST_DEV_MEDIA_DISK=1` | Separate opt-in: also read/write image files under `.pagefirst-dev/media/`. Persist already stores media inside `state.json`; use this only when you want individual media files on disk. |
| `PAGEFIRST_DEV_THEME_DIR` | Extra theme folder (absolute or relative to the repo root) loaded alongside `themes/*`. Changes reload on the next request without a restart. |

Truth values for the boolean flags: `1`, `true`, `yes`, or `on` (case-insensitive). `.pagefirst-dev/` is gitignored.

### Seed pages and themes

- Add a seed: create a module under `lib/dev/seed/` that returns a `SeedSpec` (`page`, optional `suggest` / `drift`), then register it in `seedSpecs()` in [`lib/dev/seed/index.ts`](lib/dev/seed/index.ts).
- Bundled themes live in `themes/<name>/`. Point at a theme outside the repo with `PAGEFIRST_DEV_THEME_DIR`. The mock banner’s theme switcher and `/api/dev/themes` list whatever loads.

### `/dev` panel

Available only while `PAGEFIRST_DEV_MOCK` is on (otherwise `/dev` and `/api/dev/*` return 404). Confirmed controls:

- HTTP status faults: `401`, `403`, `404`, `429` (or clear)
- `slowMs` — delay every mock Google call
- `batchFailAfter` — fail `batchUpdate` after N requests
- Simulate collaborator drift or pending suggestions on a chosen Doc
- Recent `batchUpdate` request log
- Reset mock state (same as the banner’s reset)

### `npm run dev` vs `npm run dev:mock`

`npm run dev` starts the same host and port **without** the mock flag. Without Google credentials you get sample mode: two in-memory sample pages and a “Connect Google” prompt. There is no seed library, no `/dev` panel, and no live theme reload from disk. Use `dev:mock` for editor and theme iteration; use plain `dev` (with Google env vars) when you need the real OAuth and Docs path.

### Switch to real Google

Stop `dev:mock` (or unset `PAGEFIRST_DEV_MOCK`). Run `npm run dev` and set at least:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

Register the redirect URI `http://127.0.0.1:3847/api/auth/callback` on the OAuth client. Optional Picker support needs `GOOGLE_PICKER_API_KEY` and `GOOGLE_CLOUD_PROJECT_NUMBER`; the Cloud Console restrictions those values require are under [Google Picker](#google-picker). Other production variables are listed under [Environment](#environment).

### What local mock does not verify

Dev-mock does **not** exercise Google OAuth, real Docs/Drive behaviour or quotas, publish to R2/Cloudflare, or billing. Those need a deployed environment or `npm run test:contract` (separate GCP project; see below).

## Tests and build

```bash
npm test               # unit tests
npm run test:coverage  # unit tests with the coverage floor for lib/google and lib/guard
npm run build
npm run test:http      # route handlers over HTTP against the build, with a fake Google
npm run test:e2e       # Playwright smoke test of the editor in sample mode
npm run test:e2e:mock  # Playwright editor checks against `npm run dev:mock` (#269)
npm run test:contract  # real Google Docs/Drive contract test (skips without TEST_GOOGLE_* env)
```

`test:http` and `test:e2e` need `npm run build` first. `test:e2e:mock` starts `dev:mock` itself (no build). Both Playwright commands need a Chromium from `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_PATH` to one already installed. CI runs `test:e2e:mock` inside the `integration` job when the PR touches the mock e2e paths or carries the `e2e-mock` label.

`test:contract` talks to real Google. It creates a throwaway Doc, adopts and commits edits through `lib/google`, checks the result, and deletes the Doc. It needs `TEST_GOOGLE_CLIENT_ID`, `TEST_GOOGLE_CLIENT_SECRET` and `TEST_GOOGLE_REFRESH_TOKEN` for an OAuth client in the separate `pagefirst-contract` Google Cloud project, with the scopes `documents` and `drive.file`. CI runs it weekly and on demand from the **Google contract** workflow, using secrets in the `google-contract` environment.

The **Google contract** workflow also accepts `sheets_spike`, a manual run of the Sheets lifecycle probe with a separate `drive.file`-only grant. Setup steps, the manual Picker check, and what to record are in [docs/google-sheets-spike.md](docs/google-sheets-spike.md) (tracked in [#318](https://github.com/thegreenbot/pagefirst/issues/318)).

## Environment

The server reads these variables:

- Sign-in asks for `drive.file` and identity only (no `documents` scope), so the app sees just its own files and Docs opened with the Google Picker. `GOOGLE_PICKER_API_KEY` and `GOOGLE_CLOUD_PROJECT_NUMBER` turn on the "Open a Google Doc" button. The key has to be a browser API key and the Cloud project has to allow this site; see [Google Picker](#google-picker).
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `CLOUDFLARE_ACCOUNT_ID`
- `R2_BUCKET`, `R2_API_TOKEN` — the sites bucket and a token that can only read and write that bucket.
- `PUBLISH_DOMAIN` — the domain sites are published under, e.g. `example.com` gives each site `p1a2b3c4d5.example.com`. With R2 and `DATABASE_URL`, each account publishes to its own site. Operator steps: [runbooks/site-publishing.md](runbooks/site-publishing.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)).
- `THEME_REGISTRY_PUBLIC_KEYS` — the theme registry's Ed25519 public keys (comma-separated, for rotation). Publishes render a registry theme version only when one of these keys countersigned it. `THEME_REGISTRY_SIGNING_KEY` — the matching private key, only where versions are published. Operator steps: [runbooks/theme-registry.md](runbooks/theme-registry.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)).
- `CLOUDFLARE_BROWSER_TOKEN` — optional. An API token with only "Browser Rendering - Edit", used with `CLOUDFLARE_ACCOUNT_ID` to screenshot theme change previews and diff them pixel by pixel. Without it, previews compare markup only.
- `DATABASE_URL` — optional Neon Postgres connection string (set by the Vercel Neon integration). Without it the app runs without sessions in the database, audit or shared state. Design: [ADR 0001](docs/adr/0001-persistent-store.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)).
- `KV_REST_API_URL`, `KV_REST_API_TOKEN` — optional Upstash Redis for shared rate limits (set by the Vercel Upstash integration). Without them, limits are shared through Postgres when `DATABASE_URL` is set, otherwise kept per process.
- `TOKEN_ENCRYPTION_KEY` — 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts stored Google refresh tokens.
- `AUDIT_ADMIN_EMAILS` — optional Google emails (comma- or space-separated) that may export every account's audit events from `GET /api/audit?from=…&to=…`. Everyone signed in can read their own events.
- `PAGEFIRST_SYSTEM_ADMINS` — comma-separated Google account ids (`sub`) of the people who run the service: they invite outside theme publishers and approve their submissions (`/api/admin/theme-publishers`, `/api/admin/theme-submissions`). Unset means nobody can.
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTH`, `STRIPE_PRICE_PRO_YEAR`, `STRIPE_PRICE_TEAM_MONTH`, `STRIPE_PRICE_TEAM_YEAR` — hosted billing only; see [runbooks/billing.md](runbooks/billing.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)). `PAGEFIRST_EDITION=hosted` turns on plan gating.
- `APP_URL` — the editor origin with no trailing slash. In production that is `https://app.pagefirst.io`. Sign-in redirects, the secure session cookie, and Docs image fetches use it. When it is unset, the app uses the request's own origin (https for `*.vercel.app`).
- `MARKETING_URL` — the public site origin with no trailing slash, `https://pagefirst.io` in production. When `APP_URL` is `https://app.pagefirst.io` and this is unset, it defaults to `https://pagefirst.io`. Set it explicitly for any other pair of hosts. When it is unset and that default does not apply, marketing and the editor are served from one origin (local dev, `*.vercel.app` previews, and a self-hosted instance that has only `APP_URL`).

The hosted site is one Vercel project with two hostnames. The proxy reads the request `Host`:

| Host | What it serves |
| --- | --- |
| `pagefirst.io` | The dogfooded marketing **site** (`site_pagefirst`): `/`, `/pricing`, `/docs` as published pages via the site-worker pipeline, plus Next `/privacy` and `/terms` for OAuth legal URLs. |
| `app.pagefirst.io` | The editor: the page library at `/`, `/edit/…`, `/orgs`, `/site/speed`, `/admin`, `/plan`, `/published/…`, and the editor APIs (`/api/auth`, `/api/v1`, `/api/mcp`, OAuth). |
| `127.0.0.1:3847`, `*.vercel.app`, or any host when the two origins are not different | Both. `/` is the published marketing site and the library is `/library`. Editor paths stay `/edit/…`. |

An editor path on the apex redirects (308) to the same path on the app host. A marketing path on the app host redirects to the apex. The app host's `/` is the library, so it stays. OAuth errors (`?google=`) land on that library. Session cookies stay host-only (`__Host-pf_session` on https) and are set on the app host. The marketing site does not read them. Other customer sites stay on `PUBLISH_DOMAIN` labels; `app` is reserved so a customer cannot claim `app.pagefirst.io`. Operator bootstrap: `publishMarketingSite()` in `lib/marketing/publish.ts` writes the marketing pages and `hosts/<marketing-host>` records when R2 is configured.

Set them in the server environment. This repository does not include values for them.

### Google Picker

`GOOGLE_PICKER_API_KEY` and `GOOGLE_CLOUD_PROJECT_NUMBER` are read at runtime on the server (they are not `NEXT_PUBLIC_` variables) and sent to the signed-in browser when it opens the picker. The route rejects a missing, quoted, or non-key value before Google's iframe can show "The API developer key is invalid."

In Google Cloud Console, on the project whose **project number** you set as `GOOGLE_CLOUD_PROJECT_NUMBER`:

1. Enable **Google Picker API** (APIs & Services → Library).
2. Create an API key (APIs & Services → Credentials → Create credentials → API key). Copy the key itself. It starts with `AIza`. Do not paste the OAuth client id (`….apps.googleusercontent.com`), and do not wrap the value in quotes in Vercel or `.env`.
3. Edit that key. Under **API restrictions**, choose Restrict key and allow only **Google Picker API**. This browser key is not used for Drive calls; those use the person's OAuth token.
4. Under **Application restrictions**, choose **Websites** and allow every origin that opens the picker:
   - `https://app.pagefirst.io/*` — production editor
   - `https://docs.google.com/*` — required. The picker runs in a `docs.google.com` iframe, and without this entry Google reports that the API developer key is invalid
   - `http://127.0.0.1:3847/*` — local `npm run dev` (not `localhost`; Google treats them as different referrers)
   - a preview host when you exercise the picker there, for example `https://*.vercel.app/*`

`GOOGLE_CLOUD_PROJECT_NUMBER` is that project's numeric project number (the picker app id), not the project id string. The app sends `Referrer-Policy: strict-origin-when-cross-origin`, so Google receives the page origin on the cross-origin picker request. A website list that only allows `pagefirst.io` or an old preview host does not match `https://app.pagefirst.io`. The picker client also sets its origin to `window.location.origin` (no trailing slash) so the custom domain is the origin Google checks. Restriction edits can take a few minutes to apply. Leave the website and API restrictions in place; removing them is not the fix.

Register the Google redirect URI as `APP_URL` plus `/api/auth/callback`. In production that is `https://app.pagefirst.io/api/auth/callback`. On the local dev server that is `http://127.0.0.1:3847/api/auth/callback`.

## Self-hosting

[infra/instance](infra/instance/README.md) stands up a full instance (app, database, publish bucket and Worker, encryption key) from one config file, for self-hosting or a dedicated single-tenant instance. Upgrades: [runbooks/instance-upgrade.md](runbooks/instance-upgrade.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)).

## MCP

Agents can create, edit, import and publish pages over a remote MCP server at `/api/mcp`, with OAuth or an API key. See [docs/mcp.md](docs/mcp.md).

## Enterprise

SCIM provisioning and a Google Workspace domain lock live in [enterprise/](enterprise/README.md), under a separate license. Setup: [runbooks/scim-setup.md](runbooks/scim-setup.md) (private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs)).

## Branches

`develop` is where features merge. Releases are `release/vX.Y.Z` branches merged into `main` and tagged `vX.Y.Z`. Direct pushes to `main` are blocked. Pull requests run lint, unit tests, and a security audit via `npm run ci`. The rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md). The threat model and incident runbooks live in private [pagefirst-docs](https://github.com/thegreenbot/pagefirst-docs) ([pointer](docs/security/threat-model.md)).

## License

Pagefirst is licensed under the [Apache License 2.0](LICENSE), with a [Contributor License Agreement](CLA.md) for contributions. Enterprise features (SSO/SAML, SCIM) will live in a separate folder under a commercial license, which keeps its own `LICENSE`. The Pagefirst name is covered by the [trademark policy](TRADEMARKS.md), not by the license (see `NOTICE`).

## Private docs

Architecture decision records, runbooks and vendor-integration detail live in private [`thegreenbot/pagefirst-docs`](https://github.com/thegreenbot/pagefirst-docs). Paths such as `docs/adr/`, `runbooks/` and `PLAN.md` in this repo are short pointers. Mock runtime internals belong there too; this README covers setup and day-to-day use only.
