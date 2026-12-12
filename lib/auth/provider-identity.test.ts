import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query, transaction } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import type { ProviderId } from "@/lib/content/provider";
import { resolveProviderIdentity } from "./provider-identity";

const url = testDatabaseUrl();

describe("provider identity", { skip: !url }, () => {
  before(async () => {
    process.env.DATABASE_URL = url!;
    await resetTestDatabase(url!);
  });
  after(closeDatabase);

  const resolve = (provider: string, subject: string, email: string | null, verifiedHostedDomain?: string | null) =>
    transaction((client) => resolveProviderIdentity(client, { provider: provider as ProviderId, subject, email, verifiedHostedDomain }));

  test("Google keeps its original account key and hosted domain", async () => {
    assert.equal(await resolve("google", "g-123", "a@corp.test", "corp.test"), "g-123");
    const rows = await query<{ hd: string | null }>("SELECT hd FROM users WHERE sub = 'g-123'");
    assert.equal(rows[0]?.hd, "corp.test");
  });

  test("another provider with the same email gets its own account and never inherits a domain", async () => {
    const sub = await resolve("microsoft", "m-1", "a@corp.test", "corp.test");
    assert.notEqual(sub, "g-123");
    assert.match(sub, /^microsoft:/);
    const rows = await query<{ hd: string | null }>("SELECT hd FROM users WHERE sub = $1", [sub]);
    assert.equal(rows[0]?.hd, null);
    assert.equal(await resolve("microsoft", "m-1", "a@corp.test"), sub, "same provider subject resolves to the same account");
  });
});
