import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { closeDatabase, query, upsertUser } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { issueBearer, revokeApiKey } from "@/lib/auth/api-keys";
import { addMember, personalOrgId } from "@/lib/tenant/orgs";
import { removeOrgMember } from "@/lib/tenant/members";
import { siteForOwner } from "@/lib/site/theme-config";
import { authorizeJob, parseJobCredential } from "./authorize";
import { advanceJob, publishRefusal } from "./run";
import { createJob, getJob, jobCounts, readJobById } from "./store";

const url = testDatabaseUrl();

async function newJob(credentialId: string, sub: string, siteId?: string) {
  return createJob({
    credentialId,
    sub,
    scopes: ["pages:publish"],
    kind: "publish",
    dryRun: false,
    policy: {},
    items: [{ fileId: "file1", params: { latest: true, public: true } }, { fileId: "file2", params: { latest: true, public: true } }],
    ...(siteId ? { siteId } : {}),
  });
}

describe("publishRefusal", () => {
  test("an ok publish is not a refusal; denied and failed ones become item errors with a stable code", () => {
    assert.equal(publishRefusal({ outcome: "ok", errorCode: "public" }), null);
    assert.deepEqual(publishRefusal({ outcome: "denied", errorCode: "public:plan_limit:publishesPerDay" }, "Your free plan includes 20 publishes per day."), {
      status: "error",
      code: "plan_limit",
      message: "Your free plan includes 20 publishes per day.",
    });
    assert.equal(publishRefusal({ outcome: "error", errorCode: "public:upload_failed" })?.code, "upload_failed");
    assert.equal(publishRefusal({ outcome: "denied", errorCode: "public:not_configured" })?.status, "error");
    assert.equal(publishRefusal({ outcome: "error", errorCode: null })?.code, "publish_failed");
  });
});

describe("parseJobCredential", () => {
  test("reads the kind and id and ignores the sub", () => {
    assert.deepEqual(parseJobCredential("api_key:abc:123"), { kind: "api_key", id: "abc" });
    assert.equal(parseJobCredential("junk"), null);
  });
});

describe("jobs stop when their credential or membership goes", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await resetTestDatabase(url!);
  });
  beforeEach(async () => {
    await query("DELETE FROM jobs");
    await query("DELETE FROM api_keys");
    await query("DELETE FROM oauth_tokens");
    await query("DELETE FROM organizations");
    await query("DELETE FROM users");
    await upsertUser("owner", "o@example.com");
    await upsertUser("member", "m@example.com");
  });
  after(async () => {
    await closeDatabase();
  });

  test("a revoked API key cancels its queued job at once, and the runner claims nothing", async () => {
    const { record } = await issueBearer("owner", { name: "bulk", scopes: ["pages:publish"] });
    const job = await newJob(`api_key:${record.id}:owner`, "owner");
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: true });
    assert.equal(await revokeApiKey("owner", record.id), true);
    const after = (await getJob(job.id, `api_key:${record.id}:owner`))!;
    assert.equal(after.status, "cancelled");
    assert.equal((await jobCounts(job.id)).cancelled, 2);
  });

  test("an expired or unknown key fails the check before any item is claimed", async () => {
    const { record } = await issueBearer("owner", { name: "bulk", scopes: ["pages:publish"] });
    const job = await newJob(`api_key:${record.id}:owner`, "owner");
    await query("UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1", [record.id]);
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: false, code: "credential_revoked" });
    assert.deepEqual(await advanceJob(job.id), { done: true });
    const counts = await jobCounts(job.id);
    assert.equal(counts.running, 0);
    assert.equal(counts.cancelled, 2);
    const ghost = await newJob(`api_key:${randomUUID()}:owner`, "owner");
    assert.deepEqual(await authorizeJob((await readJobById(ghost.id))!), { ok: false, code: "credential_revoked" });
  });

  test("an OAuth job needs a live token for that client and user", async () => {
    const job = await newJob("oauth:pf_client_x:owner", "owner");
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: false, code: "credential_revoked" });
    await query("INSERT INTO oauth_clients (client_id, name, redirect_uris) VALUES ('pf_client_x', 'x', ARRAY['https://x.example/cb'])");
    await query(
      `INSERT INTO oauth_tokens (token_hash, kind, family_id, client_id, sub, scopes, expires_at)
       VALUES ('h1', 'refresh', $1, 'pf_client_x', 'owner', ARRAY['pages:publish'], now() + interval '1 day')`,
      [randomUUID()],
    );
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: true });
    await query("UPDATE oauth_tokens SET revoked_at = now()");
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: false, code: "credential_revoked" });
  });

  test("a member removed from the organization, or made a viewer, can no longer run a job on its site", async () => {
    const org = personalOrgId("owner");
    const siteId = await siteForOwner("owner");
    await addMember(org, "member", "editor");
    const { record } = await issueBearer("member", { name: "bulk", scopes: ["pages:publish"] });
    const job = await newJob(`api_key:${record.id}:member`, "member", siteId);
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: true });
    await query("UPDATE org_members SET role = 'viewer' WHERE org_id = $1 AND sub = 'member'", [org]);
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: false, code: "membership_revoked" });
    await query("UPDATE org_members SET role = 'editor' WHERE org_id = $1 AND sub = 'member'", [org]);
    assert.deepEqual(await authorizeJob((await readJobById(job.id))!), { ok: true });
    await removeOrgMember(org, "owner", "member");
    assert.equal((await readJobById(job.id))!.status, "cancelled");
  });
});
