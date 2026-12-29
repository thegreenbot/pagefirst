import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  getOneDriveSpikeConfig,
  normalizeSpikeSharePointOrigin,
  oneDriveSpikeEnabled,
  spikeSharePointOrigin,
} from "./spike-config";

describe("lib/onedrive/spike-config", () => {
  test("disables spike unconditionally on Vercel production even when flags and client IDs are set", () => {
    assert.equal(
      oneDriveSpikeEnabled({
        VERCEL_ENV: "production",
        PAGEFIRST_ONEDRIVE_SPIKE: "1",
        MICROSOFT_SPIKE_CLIENT_ID: "client-id",
        MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER: "appfolder-id",
      }),
      false,
    );
  });

  test("enables spike via explicit flag, either client ID, or safe local dev-mock", () => {
    assert.equal(oneDriveSpikeEnabled({}), false);
    assert.equal(oneDriveSpikeEnabled({ PAGEFIRST_ONEDRIVE_SPIKE: "true" }), true);
    assert.equal(oneDriveSpikeEnabled({ PAGEFIRST_ONEDRIVE_SPIKE: "0" }), false);
    assert.equal(oneDriveSpikeEnabled({ MICROSOFT_SPIKE_CLIENT_ID: "rw-id" }), true);
    assert.equal(oneDriveSpikeEnabled({ MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER: "af-id" }), true);
    assert.equal(oneDriveSpikeEnabled({ VERCEL_ENV: "preview", MICROSOFT_SPIKE_CLIENT_ID: "rw-id" }), true);
    assert.equal(oneDriveSpikeEnabled({ PAGEFIRST_DEV_MOCK: "1", NODE_ENV: "development" }), true);
    // Does not throw when dev-mock is forbidden by NODE_ENV=production.
    assert.equal(oneDriveSpikeEnabled({ PAGEFIRST_DEV_MOCK: "1", NODE_ENV: "production" }), false);
  });

  test("normalizes valid SharePoint/OneDrive origins and rejects unsafe or non-SharePoint hosts", () => {
    assert.equal(normalizeSpikeSharePointOrigin("https://contoso-my.sharepoint.com"), "https://contoso-my.sharepoint.com");
    assert.equal(normalizeSpikeSharePointOrigin("https://contoso-my.sharepoint.com/"), "https://contoso-my.sharepoint.com");
    assert.equal(normalizeSpikeSharePointOrigin("https://contoso.sharepoint-df.com:443"), "https://contoso.sharepoint-df.com");

    for (const bad of [
      undefined,
      "",
      "http://contoso-my.sharepoint.com",
      "https://user:pass@contoso-my.sharepoint.com",
      "https://contoso-my.sharepoint.com:8443",
      "https://contoso-my.sharepoint.com/personal/alice",
      "https://contoso-my.sharepoint.com?x=1",
      "https://contoso-my.sharepoint.com#frag",
      "https://evil.example.com",
      "https://contoso.sharepoint.com.evil.com",
      "not-a-url",
    ]) {
      assert.equal(normalizeSpikeSharePointOrigin(bad), null, `expected null for ${String(bad)}`);
    }
  });

  test("getOneDriveSpikeConfig returns trimmed public config", () => {
    const config = getOneDriveSpikeConfig({
      VERCEL_ENV: "preview",
      MICROSOFT_SPIKE_CLIENT_ID: "  rw-123  ",
      MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER: "  af-456 ",
      MICROSOFT_SPIKE_SHAREPOINT_HOST: "https://acme-my.sharepoint.com/",
    });
    assert.deepEqual(config, {
      enabled: true,
      readWriteClientId: "rw-123",
      appFolderClientId: "af-456",
      sharePointOrigin: "https://acme-my.sharepoint.com",
      devMock: false,
    });
    assert.equal(
      spikeSharePointOrigin({ MICROSOFT_SPIKE_SHAREPOINT_HOST: "https://evil.example.com" }),
      null,
    );
  });
});
