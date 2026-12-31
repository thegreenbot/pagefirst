import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./server.mjs";

describe("OneDrive staging spike (#324)", () => {
  let app;
  before(async () => {
    app = await startApp({
      google: false,
      env: {
        PAGEFIRST_ONEDRIVE_SPIKE: "1",
        MICROSOFT_SPIKE_SHAREPOINT_HOST: "https://contoso-my.sharepoint.com",
      },
    });
  });
  after(async () => {
    await app?.stop();
  });

  test("GET /onedrive-spike serves nonce CSP with scoped OneDrive/SharePoint origins and noindex", async () => {
    const res = await fetch(`${app.base}/onedrive-spike`);
    assert.equal(res.status, 200);
    const policy = res.headers.get("content-security-policy") ?? "";
    assert.match(policy, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    assert.match(policy, /frame-src[^;]*https:\/\/onedrive\.live\.com/);
    assert.match(policy, /frame-src[^;]*https:\/\/contoso-my\.sharepoint\.com/);
    assert.match(policy, /form-action[^;]*https:\/\/onedrive\.live\.com/);
    assert.match(policy, /form-action[^;]*https:\/\/contoso-my\.sharepoint\.com/);
    assert.match(policy, /connect-src[^;]*https:\/\/login\.microsoftonline\.com/);
    assert.match(policy, /connect-src[^;]*https:\/\/graph\.microsoft\.com/);
    assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  });

  test("GET /library CSP does not include OneDrive spike origins", async () => {
    const res = await fetch(`${app.base}/library`);
    assert.equal(res.status, 200);
    const policy = res.headers.get("content-security-policy") ?? "";
    const hosts = new Set(
      policy
        .split(/[\s;]+/)
        .flatMap((token) => {
          try {
            return [new URL(token).hostname];
          } catch {
            return [];
          }
        }),
    );
    assert.equal(hosts.has("onedrive.live.com"), false);
    assert.equal(hosts.has("contoso-my.sharepoint.com"), false);
    assert.equal(hosts.has("login.microsoftonline.com"), false);
    assert.equal(hosts.has("graph.microsoft.com"), false);
  });

  test("GET /api/onedrive-spike/self-check passes all offline checks", async () => {
    const res = await fetch(`${app.base}/api/onedrive-spike/self-check`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.ok(Array.isArray(body.checks) && body.checks.length === 3);
    for (const check of body.checks) {
      assert.equal(check.ok, true, `${check.name}: ${check.detail}`);
    }
  });

  test("GET /api/onedrive-spike/fixture returns a DOCX verified by POST /api/onedrive-spike/verify-docx", async () => {
    const fixtureRes = await fetch(`${app.base}/api/onedrive-spike/fixture`);
    assert.equal(fixtureRes.status, 200);
    assert.match(
      fixtureRes.headers.get("content-type") ?? "",
      /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/,
    );
    const bytes = new Uint8Array(await fixtureRes.arrayBuffer());
    assert.ok(bytes.byteLength > 100);
    // ZIP local file header magic bytes "PK\x03\x04"
    assert.equal(bytes[0], 0x50);
    assert.equal(bytes[1], 0x4b);
    assert.equal(bytes[2], 0x03);
    assert.equal(bytes[3], 0x04);

    const verifyRes = await fetch(`${app.base}/api/onedrive-spike/verify-docx`, {
      method: "POST",
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "sec-fetch-site": "same-origin",
      },
      body: bytes,
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.equal(verifyBody.ok, true);
    assert.equal(verifyBody.verification.passed, true);
    assert.deepEqual(verifyBody.verification.foundTags, ["n_heading-v1", "n_body", "n_image"]);
  });
});
