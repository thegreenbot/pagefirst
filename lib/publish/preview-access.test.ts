import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { PREVIEW_TTL_HOURS, readPreview, savePreview } from "./preview";

const url = testDatabaseUrl();

describe("preview access", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  before(async () => {
    await resetTestDatabase(url!);
    // Accounts exist only when Google sign-in is configured.
    process.env.GOOGLE_CLIENT_ID = "test-client";
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  });
  after(async () => {
    for (const [name, value] of [["GOOGLE_CLIENT_ID", saved.id], ["GOOGLE_CLIENT_SECRET", saved.secret]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await closeDatabase();
  });

  test("only the account that rendered a preview can read it", async () => {
    await savePreview("doc-a", "<p>secret</p>", "default-src 'none'", "r1", "owner");
    assert.equal((await readPreview("doc-a", "owner"))?.html, "<p>secret</p>");
    assert.equal(await readPreview("doc-a", "someone-else"), null);
    assert.equal(await readPreview("doc-a", null), null, "signed out gets nothing");
  });

  test("previews saved without an owner are not served", async () => {
    await savePreview("doc-legacy", "<p>old</p>", "default-src 'none'", "r1", null);
    assert.equal(await readPreview("doc-legacy", "owner"), null);
  });

  test("an expired preview is gone", async () => {
    await savePreview("doc-old", "<p>x</p>", "default-src 'none'", "r1", "owner");
    await query("UPDATE previews SET updated_at = now() - make_interval(hours => $1) WHERE file_id = 'doc-old'", [PREVIEW_TTL_HOURS + 1]);
    assert.equal(await readPreview("doc-old", "owner"), null);
  });
});
