import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildPickerV8ActionUrl,
  buildPickerV8Config,
  classifyMicrosoftAccount,
  compareSpikeItemId,
  decodeJwtToken,
  formatSpikeMarkdownReport,
  isTrustedPickerInitialize,
  MICROSOFT_CONSUMER_TENANT_ID,
  ONEDRIVE_PERSONAL_PICKER_ORIGIN,
  ONEDRIVE_PERSONAL_PICKER_URL,
} from "./spike-protocol";

function encodeSegment(obj: object): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

describe("lib/onedrive/spike-protocol", () => {
  test("decodeJwtToken handles JWT, JWE, and opaque consumer tokens without throwing", () => {
    const jwt = `${encodeSegment({ alg: "RS256" })}.${encodeSegment({ aud: "app-1", scp: "Files.ReadWrite", tid: "t1" })}.sig`;
    const decodedJwt = decodeJwtToken(jwt);
    assert.equal(decodedJwt.format, "jwt");
    if (decodedJwt.format === "jwt") {
      assert.equal(decodedJwt.header.alg, "RS256");
      assert.equal(decodedJwt.payload.aud, "app-1");
      assert.equal(decodedJwt.payload.scp, "Files.ReadWrite");
    }

    const jwe = `${encodeSegment({ alg: "dir", enc: "A256GCM" })}.a.b.c.d`;
    const decodedJwe = decodeJwtToken(jwe);
    assert.equal(decodedJwe.format, "jwe");
    if (decodedJwe.format === "jwe") {
      assert.equal(decodedJwe.header.enc, "A256GCM");
    }

    assert.deepEqual(decodeJwtToken("EwAoA8l6BAAU...opaque"), { format: "opaque" });
    assert.deepEqual(decodeJwtToken(""), { format: "opaque" });
    assert.deepEqual(decodeJwtToken("not.valid.jwt"), { format: "opaque" });
  });

  test("classifyMicrosoftAccount distinguishes personal consumer tenant and org tenants", () => {
    assert.equal(classifyMicrosoftAccount(MICROSOFT_CONSUMER_TENANT_ID), "personal");
    assert.equal(classifyMicrosoftAccount("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"), "work_or_school");
    assert.equal(classifyMicrosoftAccount(""), "unknown");
    assert.equal(classifyMicrosoftAccount(null), "unknown");
    assert.equal(classifyMicrosoftAccount("bad/tenant"), "unknown");
  });

  test("compareSpikeItemId allows Personal ! IDs for OneDrive while rejecting them for Google", () => {
    assert.deepEqual(compareSpikeItemId("ABC123!456"), {
      id: "ABC123!456",
      oneDriveValid: true,
      googleValid: false,
      containsBang: true,
    });
    assert.deepEqual(compareSpikeItemId("plain_id-123"), {
      id: "plain_id-123",
      oneDriveValid: true,
      googleValid: true,
      containsBang: false,
    });
    assert.equal(compareSpikeItemId("../escape").oneDriveValid, false);
  });

  test("buildPickerV8Config and buildPickerV8ActionUrl build Personal and Work/School URLs", () => {
    const personalCfg = buildPickerV8Config({
      accountType: "personal",
      origin: "https://preview.example.com",
      channelId: "chan-1",
    });
    assert.deepEqual(personalCfg.entry, { oneDrive: {} });
    const personalUrl = buildPickerV8ActionUrl({ accountType: "personal", options: personalCfg });
    assert.equal(personalUrl.expectedOrigin, ONEDRIVE_PERSONAL_PICKER_ORIGIN);
    assert.ok(personalUrl.actionUrl.startsWith(`${ONEDRIVE_PERSONAL_PICKER_URL}?`));

    const orgCfg = buildPickerV8Config({
      accountType: "work_or_school",
      origin: "https://preview.example.com",
      channelId: "chan-2",
      listUrl: "https://contoso-my.sharepoint.com/personal/alice_contoso_onmicrosoft_com",
    });
    assert.deepEqual(orgCfg.entry, {
      sharePoint: { byPath: { list: "https://contoso-my.sharepoint.com/personal/alice_contoso_onmicrosoft_com" } },
    });
    const orgUrl = buildPickerV8ActionUrl({
      accountType: "work_or_school",
      sharePointOrigin: "https://contoso-my.sharepoint.com",
      options: orgCfg,
    });
    assert.equal(orgUrl.expectedOrigin, "https://contoso-my.sharepoint.com");
    assert.ok(orgUrl.actionUrl.startsWith("https://contoso-my.sharepoint.com/_layouts/15/FilePicker.aspx?"));
    assert.throws(
      () => buildPickerV8ActionUrl({ accountType: "work_or_school", options: orgCfg }),
      /SharePoint\/OneDrive origin/i,
    );
  });

  test("isTrustedPickerInitialize enforces origin, source, type, channelId, and port", () => {
    const valid = {
      eventOrigin: "https://onedrive.live.com",
      expectedOrigin: "https://onedrive.live.com",
      sourceMatchesWindow: true,
      data: { type: "initialize", channelId: "chan-1" },
      expectedChannelId: "chan-1",
      hasPort: true,
    };
    assert.equal(isTrustedPickerInitialize(valid), true);
    assert.equal(isTrustedPickerInitialize({ ...valid, eventOrigin: "https://evil.example" }), false);
    assert.equal(isTrustedPickerInitialize({ ...valid, sourceMatchesWindow: false }), false);
    assert.equal(isTrustedPickerInitialize({ ...valid, hasPort: false }), false);
    assert.equal(isTrustedPickerInitialize({ ...valid, data: { type: "other", channelId: "chan-1" } }), false);
    assert.equal(isTrustedPickerInitialize({ ...valid, data: { type: "initialize", channelId: "wrong" } }), false);
    assert.equal(isTrustedPickerInitialize({ ...valid, data: null }), false);
  });

  test("formatSpikeMarkdownReport renders structured tables for all steps", () => {
    const md = formatSpikeMarkdownReport({
      decision: "go",
      recommendedScopeSet: "Files.ReadWrite",
      recommendedWritePath: "simple PUT + createUploadSession >4MB",
      sharePointOrigin: "https://contoso-my.sharepoint.com",
      step3: [
        {
          accountType: "personal",
          scopeSet: "Files.ReadWrite",
          issuer: "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0",
          tenantId: "9188040d-6c67-4c5b-b112-36a304b66dad",
          consentUx: "user consent",
          refreshResult: "ok",
          existingFileAccess: "HTTP 200",
        },
      ],
      step4: [
        {
          accountType: "personal",
          pickedId: "ABC123!456",
          oneDriveValid: true,
          googleValid: false,
          containsBang: true,
          pickerTokenAud: "onedrive",
          pickerTokenScp: "OneDrive.ReadWrite",
          graphTokenAud: "graph",
          graphTokenScp: "Files.ReadWrite",
          cspViolations: [],
        },
      ],
      step5: [
        {
          accountType: "personal",
          tagsKept: "3/3",
          altPreserved: "true",
          imagePreserved: "present=true, exact=true",
          simplePutStale: "HTTP 412",
          simplePutFresh: "HTTP 200",
          uploadSessionStaleAtCreate: "HTTP 412",
          uploadSessionMidEdit: "HTTP 412",
        },
      ],
      notes: "All clear.",
    });
    assert.match(md, /## OneDrive Staging Spike Findings \(#324\)/);
    assert.match(md, /`ABC123!456`/);
    assert.match(md, /HTTP 412/);
    assert.ok(md.split("\n").includes("- **Work/School OneDrive origin:** https://contoso-my.sharepoint.com"));
    assert.match(md, /All clear\./);
  });
});
