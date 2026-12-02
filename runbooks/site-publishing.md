# Set up per-site publishing (R2 + Worker)

Each account publishes to its own folder in one R2 bucket, and one Worker serves every site (#94). This is a one-time setup in Cloudflare and Vercel. Never paste the token anywhere but the Vercel environment settings.

1. **Domain.** Add the publish domain to Cloudflare (Websites → Add a site) if it isn't there already.
2. **Bucket.** R2 → Create bucket → name it `pagefirst-sites`.
3. **Token for the app.** Create a Cloudflare *account* API token (Manage account → Account API tokens) with the permission *Workers R2 Storage: Edit*. The app writes objects through Cloudflare's REST API, which rejects a token that only has the bucket-scoped *Workers R2 Storage Bucket Item: Edit* permission (it answers 403, so publishing and custom domains fail). Cloudflare offers *Workers R2 Storage* only account-wide, so the token can reach every R2 bucket in the account; keep other buckets out of that account, or use a separate one. Copy the token value.
4. **Worker.** From `worker/` in this repo, set the route in `wrangler.toml` to `*.<your domain>/*` with your zone, then run `npx wrangler deploy`. The Worker reads the bucket through its `SITES` binding and needs no token.
5. **DNS.** Add a proxied wildcard record `*` (for example an `AAAA` to `100::`) so every site subdomain reaches the Worker.
6. **Vercel env vars** (Production): `R2_BUCKET=pagefirst-sites`, `R2_API_TOKEN=<token from step 3>`, `CLOUDFLARE_ACCOUNT_ID=<account id>`, `PUBLISH_DOMAIN=<your domain>`. Redeploy.
7. **Check.** Publish a page with "public" on. The response URL should be `https://p……….<your domain>/<path>` and load with a `Content-Security-Policy` header.

The old shared Pages project, its `CLOUDFLARE_API_TOKEN` and `PUBLISH_ALLOWLIST` are no longer used by the app (#94). If they are still set in your deployment environment, delete them and the Pages project.
