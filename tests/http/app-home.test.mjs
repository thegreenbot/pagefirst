import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApp } from "./server.mjs";

describe("signed-out app home", () => {
  let app;

  before(async () => {
    app = await startApp({ google: true });
  });

  after(async () => {
    await app?.stop();
  });

  test("shows the app overview and entry points without exposing editor data", async () => {
    const response = await fetch(`${app.base}/?return=%2Fedit%2Fdocument-123`, { redirect: "manual" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
    assert.match(html, /Turn Google Docs into web pages\./);
    assert.match(html, /href="\/api\/auth\/google\?return=%2Fedit%2Fdocument-123"/);
    assert.match(html, /href="\/sandbox"/);
    assert.match(html, /href="https:\/\/pagefirst\.io"/);
    assert.doesNotMatch(html, /href="\/edit\/|name="title"/);
  });
});
