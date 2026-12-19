import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { closeDatabase, query, upsertUser } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { siteForOwner } from "@/lib/site/theme-config";
import { canAccessSite } from "@/lib/tenant/orgs";
import { bindMarketingSite } from "./owner";
import { MARKETING_SITE_ID } from "./site";

const url = testDatabaseUrl();

describe("marketing site owner", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await resetTestDatabase(url!);
  });
  beforeEach(async () => {
    await query("DELETE FROM organizations");
    await query("DELETE FROM users");
    await upsertUser("owner", "owner@example.com");
    await upsertUser("other", "other@example.com");
  });
  after(closeDatabase);

  test("binding makes site_pagefirst the owner's site, even if they already had one", async () => {
    const own = await siteForOwner("owner");
    assert.notEqual(own, MARKETING_SITE_ID);
    const result = await bindMarketingSite("owner");
    assert.deepEqual(result, { siteId: MARKETING_SITE_ID, ownerSub: "owner", created: true, previousOwnerSub: null });
    assert.equal(await siteForOwner("owner"), MARKETING_SITE_ID);
  });

  test("binding twice is a no-op and other accounts keep their own site", async () => {
    await bindMarketingSite("owner");
    assert.equal((await bindMarketingSite("owner")).created, false);
    assert.notEqual(await siteForOwner("other"), MARKETING_SITE_ID);
    assert.equal(await canAccessSite("other", MARKETING_SITE_ID), false);
  });
});
