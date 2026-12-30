// Sheets-backed data tables (#320).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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

describe("data tables", { skip: dbUrl ? false : "set TEST_DATABASE_URL to run" }, () => {
  let app;
  let cookie;
  let siteId;

  before(async () => {
    await sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    app = await startApp({
      google: true,
      env: {
        DATABASE_URL: dbUrl,
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      },
    });
    const start = await fetch(`${app.base}/api/auth/google`, { redirect: "manual" });
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    const res = await fetch(`${app.base}/api/auth/callback?code=good&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { cookie: cookieHeader(cookiesFrom(start)) },
    });
    cookie = `pf_session=${cookiesFrom(res).pf_session}`;
    await fetch(`${app.base}/api/site/theme`, { headers: { cookie } });
    const [site] = await sql("SELECT id FROM sites WHERE owner_sub = 'fake-sub'");
    siteId = site.id;
    await sql("UPDATE sites SET drive_root_folder_id = 'folderSiteRoot01', drive_root_folder_name = 'Site root' WHERE id = $1", [siteId]);
  });
  after(async () => {
    await app?.stop();
  });

  test("creates a private Sheet in the managed asset folder and stores the binding", async () => {
    const created = await fetch(`${app.base}/api/pages/doc1/data-tables`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", origin: app.base },
      body: JSON.stringify({ nodeId: "block_table01", caption: "Prices", pageTitle: "Doc one" }),
    });
    const body = await created.json();
    assert.equal(created.status, 200, JSON.stringify(body));
    assert.equal(body.table.caption, "Prices");
    assert.ok(body.table.sheetFileId);
    const [row] = await sql("SELECT sheet_file_id, tab_name, a1_range, actor_sub FROM data_table_bindings WHERE file_id = 'doc1' AND node_id = 'block_table01'");
    assert.equal(row.actor_sub, "fake-sub");
    assert.equal(row.tab_name, "Sheet1");
    assert.match(row.a1_range, /Sheet1/);
    const write = await fetch(`${app.base}/api/pages/doc1/data-tables/block_table01`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", origin: app.base },
      body: JSON.stringify({ headerRow: true, rows: [["Name", "Qty"], ["=1+2", "3"]], force: true }),
    });
    const saved = await write.json();
    assert.equal(write.status, 200, JSON.stringify(saved));
    assert.equal(saved.table.rows[1][0], "=1+2");
  });
});
