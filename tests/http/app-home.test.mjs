import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApp } from "./server.mjs";

describe("signed-out app home", () => {
  let app;

  before(async () => {
    app = await startApp({
      google: true,
      env: {
        APP_URL: "https://app.pagefirst.io",
        MARKETING_URL: "https://pagefirst.io",
      },
    });
  });

  after(async () => {
    await app?.stop();
  });

  const visit = (path, host = "app.pagefirst.io") => fetch(`${app.base}${path}`, {
    headers: { host, "user-agent": "Twitterbot" },
    redirect: "manual",
  });

  test("shows the app overview and entry points without exposing editor data", async () => {
    const response = await visit("/?return=%2Fedit%2Fdocument-123");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
    assert.match(html, /<link rel="canonical" href="https:\/\/pagefirst\.io\/"/);
    assert.match(html, /Turn Google Docs into web pages\./);
    assert.match(html, /href="\/api\/auth\/google\?return=%2Fedit%2Fdocument-123"/);
    assert.match(html, /href="\/sandbox"/);
    assert.match(html, /href="https:\/\/www\.pagefirst\.io"/);
    assert.doesNotMatch(html, /href="\/edit\/|name="title"/);
  });

  test("keeps the marketing homepage indexable and distinct", async () => {
    const response = await visit("/", "pagefirst.io");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-robots-tag"), null);
    assert.doesNotMatch(await response.text(), /Turn Google Docs into web pages\./);
  });
});
