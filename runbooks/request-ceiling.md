# Request ceiling, kill switch and edge cache (operations)

How the single `pagefirst-sites` Worker keeps its cost bounded and how to switch a bad site off. Architecture and the reasoning live in the private docs repo (ADR P-0010).

## What is capped

A **request** is any HTTP request the Worker handles for a site: a page view with 10 images is 11 requests. Counts come from Cloudflare's own analytics per hostname over a rolling 24 hours; a site's pagefirst.io address and its custom domains add up.

| | Free | Pro | Team | Enterprise |
|---|---|---|---|---|
| Daily ceiling per site | 300,000 (about 30K page views) | 1,500,000 | 3,000,000 | none |
| At the ceiling | site is throttled | alert only | alert only | none |
| Hard stop | same as ceiling | 5x ceiling | 5x ceiling | none |

Shared budget: all free sites together may send 1,000,000 requests a day. Above that the busiest free sites are throttled until the rest fit. Paid sites do not count toward it.

Override with env vars on the app: `PAGEFIRST_CEILING_<FREE|PRO|TEAM|ENTERPRISE>_DAILY` (a number or `unlimited`) and `PAGEFIRST_CEILING_GLOBAL_FREE_DAILY`.

## What a visitor sees

A throttled site answers `503 This site is temporarily unavailable` with `Retry-After: 3600`. It costs only the Worker request (about $0.30 per million); no R2 reads. Nothing is deleted. A blocked site (kill switch) answers `403 This site has been disabled.` A burst guard also answers `429` when one site gets more than 1,000 requests in 10 seconds in one data center.

## Reset

A job runs every 10 minutes (`.github/workflows/site-ceiling.yml` calls `GET /api/internal/sites/ceiling`). It throttles sites over their ceiling and **releases** a throttled site once its trailing-24h count is under 80% of the ceiling, so after a flood stops the site returns within about a day. Throttling and release are audited (`site.throttled`, `site.unthrottled`). To release sooner, delete `throttled/<siteId>` in the bucket. Detection lag is up to 10 minutes plus Cloudflare's analytics delay.

### Setup (once)
- GitHub repo secrets: `APP_URL` (https://app.pagefirst.io) and `CRON_SECRET` (same as the app's).
- App env vars (Vercel): `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_ANALYTICS_TOKEN` (Zone > Analytics: Read only).
- Worker: redeploy (`npx wrangler deploy` from `worker/`) to pick up the cache, the `blocked/` and `throttled/` checks and the `BURST` binding.

## Kill switch

System administrators (`PAGEFIRST_SYSTEM_ADMINS`) are signed in to the app; then from the browser console or any client carrying their session:

```
POST   /api/admin/sites/block   {"target": "p123abc.pagefirst.io", "reason": "phishing"}
DELETE /api/admin/sites/block   {"target": "p123abc.pagefirst.io"}
```

`target` is any hostname of the site (its pagefirst.io host or a custom domain) or the site id. It writes `blocked/<siteId>`; every address of the site answers 403 within about 30 seconds. Audited as `admin.site_block` / `admin.site_unblock`. Emergency without the app: put any object at `blocked/<siteId>` in the bucket (Cloudflare dashboard > R2).

## Edge cache

The Worker remembers each hostname's record (site, canonical host, blocked, throttled) for 30 seconds and caches served files in the Cloudflare Cache API for their Cache-Control lifetime (HTML 60 seconds, other files 1 hour, content-addressed assets one year). Publish and unpublish purge the changed URL on the pagefirst.io address when `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_PURGE_TOKEN` (Zone > Cache Purge) are set; custom domains and unset purge fall back to the 60-second lifetime. Expected cost at 100M views a month: about $37 instead of about $140.

## Worst-case monthly cost

Cached serving is about $0.35 per million requests. One free site at its ceiling all month: 9M requests, about $3. All free sites together are bounded by the shared budget: about 30M requests, about $10. Detection lag adds about $1 per 10-minute window of a 5,000 requests a second flood.
