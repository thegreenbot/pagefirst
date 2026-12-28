import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { closeDatabase, query, upsertUser } from "@/lib/db/client";
import { resetTestDatabase, testDatabaseUrl } from "@/lib/db/test-db";
import { googleContentProvider } from "@/lib/google/content-provider";
import { MockDocs } from "@/lib/dev/mock-docs";
import { renderPageHtml } from "@/lib/page/render";
import type { ServiceContext } from "@/lib/service/context";
import { writeRootFolder } from "@/lib/site/root-folder";
import { bindMarketingSite } from "./owner";
import { marketingPages } from "./pages";
import { HOSTED_CONTACT } from "./pricing";
import { MarketingSeedError, seedMarketingPages } from "./seed";
import { MARKETING_SITE_ID } from "./site";

const url = testDatabaseUrl();
const FOLDER = "folderMktSeed01";

function ctx(mock: MockDocs, sub: string): ServiceContext {
  return {
    actor: { sub, client: "ui" },
    source: { provider: "google", accessToken: "tok", adapter: googleContentProvider(mock.client()) },
    requestId: "req-355",
    siteId: MARKETING_SITE_ID,
  };
}

describe("marketing Doc seed (#355)", { skip: url ? false : "set TEST_DATABASE_URL to run Postgres tests" }, () => {
  before(async () => {
    await resetTestDatabase(url!);
  });
  after(closeDatabase);
  beforeEach(async () => {
    await query("TRUNCATE users, organizations, sites, site_pages CASCADE");
    await upsertUser("owner", "owner@example.com");
    await upsertUser("other", "other@example.com");
    await bindMarketingSite("owner");
  });

  test("refuses a missing Drive folder and a non-owner", async () => {
    const mock = new MockDocs();
    mock.putFolder({ id: FOLDER, name: "Marketing" });
    await assert.rejects(() => seedMarketingPages(ctx(mock, "owner")), (error: unknown) => {
      assert.ok(error instanceof MarketingSeedError);
      assert.equal(error.status, 409);
      return true;
    });
    await writeRootFolder(MARKETING_SITE_ID, FOLDER, "Marketing");
    await assert.rejects(() => seedMarketingPages(ctx(mock, "other")), (error: unknown) => {
      assert.ok(error instanceof MarketingSeedError);
      assert.equal(error.status, 404);
      return true;
    });
  });

  test("creates Docs, publishes rows, round-trips links, and stays idempotent after a partial failure", async () => {
    const mock = new MockDocs();
    mock.putFolder({ id: FOLDER, name: "Marketing" });
    await writeRootFolder(MARKETING_SITE_ID, FOLDER, "Marketing");

    let creates = 0;
    const client = mock.client();
    const adapter = googleContentProvider({
      ...client,
      createDocument: async (token, title, folderId) => {
        creates += 1;
        if (creates === 2) throw new Error("Docs write failed (500)");
        return client.createDocument(token, title, folderId);
      },
    });
    const failing: ServiceContext = { ...ctx(mock, "owner"), source: { provider: "google", accessToken: "tok", adapter } };
    await assert.rejects(() => seedMarketingPages(failing));
    const afterFail = await query<{ path: string; file_id: string }>("SELECT path, file_id FROM site_pages WHERE site_id = $1 ORDER BY path", [
      MARKETING_SITE_ID,
    ]);
    assert.deepEqual(afterFail.map((row) => row.path), ["index"]);

    const retry = await seedMarketingPages(ctx(mock, "owner"));
    assert.equal(retry.missing.length, 0);
    const rows = await query<{ path: string; file_id: string; provider: string }>(
      "SELECT path, file_id, provider FROM site_pages WHERE site_id = $1 ORDER BY path",
      [MARKETING_SITE_ID],
    );
    assert.deepEqual(rows.map((row) => row.path), ["docs", "index", "pricing"]);
    assert.ok(rows.every((row) => row.provider === "google"));
    const files = await mock.client().listDocuments("t", [FOLDER]);
    const titles = files.map((file) => file.name).sort();
    assert.deepEqual(titles, ["docs", "index", "pricing"]);
    assert.equal(files.length, 3, "retry must not create a second Doc for a path");

    const again = await seedMarketingPages(ctx(mock, "owner"));
    assert.equal(again.created.length, 0);
    assert.equal(again.skipped.length, 3);
    assert.equal((await mock.client().listDocuments("t", [FOLDER])).length, 3);

    const provider = googleContentProvider(mock.client());
    for (const target of marketingPages()) {
      const row = rows.find((item) => item.path === target.path)!;
      const read = await provider.readPage("t", row.file_id);
      const html = renderPageHtml({ ...read.page, path: target.path }, "publish").html;
      if (target.path === "index") {
        assert.match(html, /href="\/library"/);
        assert.match(html, /href="\/pricing"/);
        assert.match(html, /href="\/docs"/);
      }
      if (target.path === "pricing") assert.match(html, new RegExp(`href="mailto:${HOSTED_CONTACT}"`));
      if (target.path === "docs") assert.match(html, /href="\/library"/);
    }
  });
});
