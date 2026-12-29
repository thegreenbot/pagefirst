import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { cookieHeader, cookiesFrom, startApp } from "./server.mjs";

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || null;
if (!dbUrl && process.env.CI) throw new Error("TEST_DATABASE_URL must be set in CI");

async function sql(text, values = []) {
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}

async function signIn(base) {
  const start = await fetch(`${base}/api/auth/google`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const res = await fetch(`${base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
    redirect: "manual",
    headers: { cookie: cookieHeader(cookiesFrom(start)) },
  });
  assert.equal(new URL(res.headers.get("location")).search, "", "sign-in succeeded");
  const session = cookiesFrom(res).pf_session;
  assert.ok(session, "session cookie set");
  return `pf_session=${session}`;
}

describe("admin site access API (#390)", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  const tokenKey = randomBytes(32).toString("base64");
  let app;
  let cookie;

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: {
        DATABASE_URL: dbUrl,
        TOKEN_ENCRYPTION_KEY: tokenKey,
        PAGEFIRST_SYSTEM_ADMINS: "fake-sub",
        PUBLISH_DOMAIN: "sites-dogfood.com",
        CLOUDFLARE_ACCOUNT_ID: "acct",
        R2_BUCKET: "pagefirst-sites",
        R2_API_TOKEN: "fake-r2-token",
      },
    });
    cookie = await signIn(app.base);
    await sql(
      "INSERT INTO users (sub, email) VALUES ('owner-a', 'a@example.test'), ('owner-b', 'b@example.test'), ('member-c', 'c@example.test')",
    );
    await sql("INSERT INTO organizations (id, name, plan) VALUES ('org-a', 'Org A', 'pro')");
    await sql("INSERT INTO org_members (org_id, sub, role) VALUES ('org-a', 'owner-a', 'owner')");
    await sql(
      "INSERT INTO sites (id, owner_sub, org_id, subdomain) VALUES ('site-target', 'owner-a', 'org-a', 'target'), ('site-other', 'owner-a', 'org-a', 'other')",
    );
  });

  after(async () => {
    await app?.stop();
  });

  test("reassigns owner, manages members, unbinds, attaches/detaches domains directly, and audits before/after", async () => {
    const [{ max_id: sinceId }] = await sql("SELECT COALESCE(max(id), 0)::text AS max_id FROM audit_events");
    const jsonHeaders = { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" };

    // Site detail page + API
    const page = await fetch(`${app.base}/admin/sites/site-target`, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /site-target/);

    const detail = await fetch(`${app.base}/api/admin/sites/site-target`, { headers: { cookie } });
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).owner.sub, "owner-a");

    // Refuse missing owner on reassign
    const badReassign = await fetch(`${app.base}/api/admin/sites/site-target/owner`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "reassign" }),
    });
    assert.equal(badReassign.status, 400);

    // Refuse unbind without confirm: true
    const badUnbind = await fetch(`${app.base}/api/admin/sites/site-target/owner`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "unbind" }),
    });
    assert.equal(badUnbind.status, 400);

    // Reassign site-target only; site-other stays on owner-a/org-a
    const reassign = await fetch(`${app.base}/api/admin/sites/site-target/owner`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "reassign", ownerSub: "owner-b" }),
    });
    assert.equal(reassign.status, 200);
    const reassignBody = await reassign.json();
    assert.equal(reassignBody.before.ownerSub, "owner-a");
    assert.equal(reassignBody.after.ownerSub, "owner-b");
    const [otherSite] = await sql("SELECT owner_sub, org_id FROM sites WHERE id = 'site-other'");
    assert.equal(otherSite.owner_sub, "owner-a");
    assert.equal(otherSite.org_id, "org-a");

    // Add member (works even on personal org!)
    const addMember = await fetch(`${app.base}/api/admin/sites/site-target/members`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ sub: "member-c", role: "editor" }),
    });
    assert.equal(addMember.status, 200);

    // Cannot remove owner
    const removeOwner = await fetch(`${app.base}/api/admin/sites/site-target/members/owner-b`, {
      method: "DELETE",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(removeOwner.status, 409);

    // Bodyless DELETE removes non-owner member
    const removeMember = await fetch(`${app.base}/api/admin/sites/site-target/members/member-c`, {
      method: "DELETE",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(removeMember.status, 200);

    // Explicit confirmed unbind
    const unbind = await fetch(`${app.base}/api/admin/sites/site-target/owner`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({ action: "unbind", confirm: true }),
    });
    assert.equal(unbind.status, 200);
    const [unboundSite] = await sql("SELECT owner_sub, org_id FROM sites WHERE id = 'site-target'");
    assert.equal(unboundSite.owner_sub, null);
    assert.equal(unboundSite.org_id, null);

    // Direct admin domain attach/detach
    const refusedApp = await fetch(`${app.base}/api/admin/sites/site-target/domains`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ hostname: "app.sites-dogfood.com" }),
    });
    assert.equal(refusedApp.status, 400);

    const attachApex = await fetch(`${app.base}/api/admin/sites/site-target/domains`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ hostname: "sites-dogfood.com" }),
    });
    assert.equal(attachApex.status, 201);
    const apexBody = await attachApex.json();
    assert.equal(apexBody.domain.hostname, "sites-dogfood.com");
    assert.equal(apexBody.domain.providerRef, "admin:direct");
    assert.equal(apexBody.domain.status, "active");

    const attachWww = await fetch(`${app.base}/api/admin/sites/site-target/domains`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ hostname: "www.sites-dogfood.com" }),
    });
    assert.equal(attachWww.status, 201);
    const wwwBody = await attachWww.json();
    assert.equal(wwwBody.domain.hostname, "www.sites-dogfood.com");

    const detachApex = await fetch(`${app.base}/api/admin/sites/site-target/domains/${encodeURIComponent(apexBody.domain.id)}`, {
      method: "DELETE",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(detachApex.status, 200);
    assert.deepEqual(await detachApex.json(), { ok: true, hostname: "sites-dogfood.com" });

    const detachWww = await fetch(`${app.base}/api/admin/sites/site-target/domains/${encodeURIComponent(wwwBody.domain.id)}`, {
      method: "DELETE",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    assert.equal(detachWww.status, 200);
    assert.deepEqual(await detachWww.json(), { ok: true, hostname: "www.sites-dogfood.com" });

    const audits = await sql(
      "SELECT event, actor_sub, site_id, page_path FROM audit_events WHERE id > $1::bigint ORDER BY id",
      [sinceId],
    );
    const byEvent = Object.fromEntries(audits.map((a) => [a.event, a]));
    assert.equal(byEvent["admin.site.view"].actor_sub, "fake-sub");
    assert.match(byEvent["admin.site.owner_changed"].page_path, /^owner:owner-a\/org-a->owner-b\//);
    assert.match(byEvent["admin.site.member_added"].page_path, /^member:.*:member-c:none->editor$/);
    assert.match(byEvent["admin.site.member_removed"].page_path, /^member:.*:member-c:editor->none$/);
    assert.match(byEvent["admin.site.unbound"].page_path, /^unbind:owner-b\/.*->none\/none$/);
    assert.ok(audits.some((a) => a.event === "admin.site.domain_attached" && a.site_id === "site-target" && a.page_path === "sites-dogfood.com"));
    assert.ok(audits.some((a) => a.event === "admin.site.domain_detached" && a.site_id === "site-target" && a.page_path === "sites-dogfood.com"));
  });
});
