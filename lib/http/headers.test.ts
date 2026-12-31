import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { SECURITY_HEADERS, appContentSecurityPolicy, createNonce } from "./headers";

describe("appContentSecurityPolicy", () => {
  test("allows scripts only with this request's nonce in production", () => {
    const policy = appContentSecurityPolicy("abc123");
    assert.match(policy, /script-src 'self' 'nonce-abc123' 'strict-dynamic'(;|$)/);
    assert.doesNotMatch(policy, /unsafe-eval/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.match(policy, /object-src 'none'/);
    assert.match(policy, /base-uri 'none'/);
  });

  test("allows the Google Picker only when it is configured", () => {
    const directives = (picker: boolean) => appContentSecurityPolicy("n", { picker }).split("; ");
    assert.ok(!directives(false).some((d) => d.startsWith("frame-src")));
    assert.ok(directives(true).includes("frame-src https://docs.google.com https://accounts.google.com"));
    assert.ok(directives(true).includes("connect-src 'self' https://apis.google.com"));
  });

  test("adds eval and websockets only for the dev server", () => {
    const policy = appContentSecurityPolicy("n", { dev: true });
    assert.match(policy, /'unsafe-eval'/);
    assert.match(policy, /connect-src 'self' ws:/);
  });

  test("leaves CSP unchanged when oneDriveSpike is null", () => {
    assert.equal(
      appContentSecurityPolicy("n", { picker: false, oneDriveSpike: null }),
      appContentSecurityPolicy("n", { picker: false }),
    );
  });

  test("adds OneDrive Personal and optional SharePoint origins only when oneDriveSpike is enabled", () => {
    const personal = appContentSecurityPolicy("n", { picker: false, oneDriveSpike: {} }).split("; ");
    assert.ok(personal.includes("connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com"));
    assert.ok(personal.includes("frame-src https://onedrive.live.com"));
    assert.ok(personal.includes("form-action 'self' https://onedrive.live.com"));

    const both = appContentSecurityPolicy("n", {
      picker: true,
      oneDriveSpike: { sharePointOrigin: "https://contoso-my.sharepoint.com" },
    }).split("; ");
    assert.ok(
      both.includes(
        "connect-src 'self' https://apis.google.com https://login.microsoftonline.com https://graph.microsoft.com https://contoso-my.sharepoint.com",
      ),
    );
    assert.ok(
      both.includes("frame-src https://docs.google.com https://accounts.google.com https://onedrive.live.com https://contoso-my.sharepoint.com"),
    );
    assert.ok(both.includes("form-action 'self' https://onedrive.live.com https://contoso-my.sharepoint.com"));
  });
});

describe("createNonce", () => {
  test("returns a fresh base64 value each time", () => {
    const a = createNonce();
    assert.match(a, /^[A-Za-z0-9+/]{22}==$/);
    assert.notEqual(a, createNonce());
  });
});

describe("SECURITY_HEADERS", () => {
  test("covers HSTS, nosniff, referrer, framing and permissions", () => {
    const names = SECURITY_HEADERS.map((header) => header.key);
    for (const name of ["Strict-Transport-Security", "X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options", "Permissions-Policy"]) {
      assert.ok(names.includes(name), name);
    }
    // The Picker key is website-restricted. This policy still sends the origin; `no-referrer` would not (#332).
    assert.equal(SECURITY_HEADERS.find((header) => header.key === "Referrer-Policy")?.value, "strict-origin-when-cross-origin");
  });
});
