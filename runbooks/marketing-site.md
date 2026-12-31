# Hosting `pagefirst.io` as a dogfood Pagefirst site

Pagefirst is a standalone app deployed at `APP_URL` (`https://app.pagefirst.io`). It no longer has built-in marketing pages, `site_pagefirst`, `MARKETING_URL`, or dual-host routing. Public pages — including `pagefirst.io`, `/pricing`, `/docs`, `/privacy`, and `/terms` — are authored as ordinary Google Docs in a normal Pagefirst site, published to R2, and served by the generic `pagefirst-sites` Cloudflare Worker.

`PUBLISH_DOMAIN=pagefirst.io` stays set so self-service customers cannot claim `pagefirst.io` or reserved labels (`app.pagefirst.io`). A system administrator listed in `PAGEFIRST_SYSTEM_ADMINS` attaches `pagefirst.io` and `www.pagefirst.io` directly to the chosen site via `/admin/sites/<siteId>` (backed by `POST /api/admin/sites/<siteId>/domains` and `DELETE /api/admin/sites/<siteId>/domains/<domainId>`).

## Prerequisites

- The standalone-app release is merged to `main` and deployed to Vercel (`app.pagefirst.io` only). Keep `pagefirst.io` and `www.pagefirst.io` attached to Vercel until after step 6 so there is no gap during cutover.
- R2 publishing (`CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET`, `R2_API_TOKEN`, `PUBLISH_DOMAIN=pagefirst.io`) is configured on the Vercel app.
- Your Google account `sub` is in `PAGEFIRST_SYSTEM_ADMINS`.

## Cutover steps

1. **Create or pick the dogfood site in `https://app.pagefirst.io`.**
   - Bind its Google Drive folder like any other site.
   - Author and publish `index` (`/`), `pricing` (`/pricing`), `docs` (`/docs`), `privacy` (`/privacy`), and `terms` (`/terms`).
   - Link app sign-in/editor CTAs to `https://app.pagefirst.io`.

2. **Lift plan ceilings if enabled.**
   - If hosted plan gating / request ceilings are enabled, set the site's organization plan to `enterprise` in `/admin/accounts` so traffic on `pagefirst.io` is not throttled by a free-plan limit.

3. **Attach `pagefirst.io` and `www.pagefirst.io` in `/admin/sites/<siteId>`.**
   - Attach `pagefirst.io` first so it becomes the site's canonical public hostname (`canonical/<siteId>` in R2).
   - Attach `www.pagefirst.io` second so requests to `www.pagefirst.io` 301-redirect to `https://pagefirst.io/...`.
   - Both records use provider ref `admin:direct`: they skip Cloudflare for SaaS custom-hostname calls, skip customer plan limits and downgrade grace checks, and are preserved by `sweepOrphans()`.
   - Each attach and detach is audited as `admin.site.domain_attached` / `admin.site.domain_detached`.
   - Republish the site (or let the attach trigger canonical sync) if needed so the canonical URL and R2 `hosts/` records are live.

4. **Deploy the `pagefirst-sites` Worker.**
   - From `worker/`, run `npx wrangler deploy`.
   - Keep **both** Cloudflare routes on the `pagefirst.io` zone pointing at `pagefirst-sites`:
     - `*.pagefirst.io/*`
     - `*/*`

5. **Verify before flipping DNS (optional) or check R2 records.**
   - Confirm `hosts/pagefirst.io` and `hosts/www.pagefirst.io` exist in the `pagefirst-sites` R2 bucket and `canonical/<siteId>` points at `pagefirst.io`.

6. **Switch Cloudflare DNS to the Worker.**
   - Change `pagefirst.io` to proxied `AAAA 100::`.
   - Change `www.pagefirst.io` to proxied `AAAA 100::`.
   - Leave `app.pagefirst.io` as **DNS-only** `CNAME cname.vercel-dns.com` so the app never passes through the Worker.

7. **Verify live traffic.**
   - Check `/`, `/pricing`, `/docs`, `/privacy`, and `/terms` on `https://pagefirst.io` match the Google Docs content.
   - Check `https://www.pagefirst.io/...` returns a `301` redirect to `https://pagefirst.io/...`.
   - Make a small edit in Google Docs, publish from `https://app.pagefirst.io`, and confirm the change appears on `https://pagefirst.io`.
   - Check `https://app.pagefirst.io/` loads the app directly (and sends `X-Robots-Tag: noindex, nofollow`), and `https://app.pagefirst.io/library` 308-redirects to `/`.
   - Once verified, remove `pagefirst.io` and `www.pagefirst.io` from the Vercel project domains (keep `app.pagefirst.io`).

## Rollback

Revert Cloudflare DNS records to Vercel origins:

- `pagefirst.io` → DNS-only `A 76.76.21.21`
- `www.pagefirst.io` → DNS-only `CNAME cname.vercel-dns.com`

Keep `app.pagefirst.io` unchanged as DNS-only `CNAME cname.vercel-dns.com`.
