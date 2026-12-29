import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { buildMinimalDocxZip, readZipEntries } from "./docx";
import {
  buildSpikeFixtureDocx,
  isAllowedMicrosoftDownloadUrl,
  SPIKE_EXPECTED_TAGS,
  SPIKE_FIXTURE_ALT,
  verifySpikeDocx,
} from "./spike-docx";

describe("lib/onedrive/spike-docx", () => {
  test("buildSpikeFixtureDocx passes verifySpikeDocx and Python --verify", () => {
    const bytes = buildSpikeFixtureDocx();
    const result = verifySpikeDocx(bytes);
    assert.equal(result.passed, true);
    assert.deepEqual(result.foundTags, [...SPIKE_EXPECTED_TAGS]);
    assert.deepEqual(result.missingTags, []);
    assert.equal(result.hasTrackedChanges, false);
    assert.equal(result.altFound, SPIKE_FIXTURE_ALT);
    assert.equal(result.altPreserved, true);
    assert.equal(result.imagePresent, true);
    assert.equal(result.imageTarget, "media/image-3.png");
    assert.equal(result.imageBytesExactMatch, true);
    assert.deepEqual(result.parseDocxResult, {
      ok: true,
      nodeCount: 3,
      mediaCount: 1,
      title: "Stable <title> & text",
    });

    const dir = mkdtempSync(join(tmpdir(), "pf-od-verify-"));
    const docxPath = join(dir, "fixture.docx");
    try {
      writeFileSync(docxPath, bytes);
      const output = execFileSync("python3", ["tests/spikes/onedrive_docx.py", "--verify", docxPath], {
        encoding: "utf8",
      });
      assert.match(output, /PASS:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("verifySpikeDocx detects split runs, leading slash media target, tracked changes, altered PNG, and missing tags", () => {
    const baseEntries = readZipEntries(buildSpikeFixtureDocx());
    const entriesObj: Record<string, Uint8Array> = {};
    for (const [k, v] of baseEntries.entries()) entriesObj[k] = v;

    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const docXml = dec
      .decode(entriesObj["word/document.xml"])
      .replace("Stable &lt;title&gt; &amp; text", 'Stable </w:t></w:r><w:ins><w:r><w:t>edited</w:t></w:r></w:ins><w:r><w:t> &lt;title&gt; &amp; text');
    entriesObj["word/document.xml"] = enc.encode(docXml);
    entriesObj["word/_rels/document.xml.rels"] = enc.encode(
      dec.decode(entriesObj["word/_rels/document.xml.rels"]).replace('Target="media/image-3.png"', 'Target="/word/media/image-3.png"'),
    );
    // Alter one trailing byte so SHA-256 differs while image remains present.
    const alteredPng = new Uint8Array(entriesObj["word/media/image-3.png"]);
    alteredPng[alteredPng.length - 1] ^= 0xff;
    entriesObj["word/media/image-3.png"] = alteredPng;

    const wordSaved = verifySpikeDocx(buildMinimalDocxZip(entriesObj));
    assert.equal(wordSaved.allExpectedTagsPresent, true);
    assert.equal(wordSaved.hasTrackedChanges, true);
    assert.equal(wordSaved.imagePresent, true);
    assert.equal(wordSaved.imageTarget, "/word/media/image-3.png");
    assert.equal(wordSaved.imageBytesExactMatch, false);

    // Removing a tag fails verification.
    entriesObj["word/document.xml"] = enc.encode(
      dec.decode(entriesObj["word/document.xml"]).replace('w:val="n_body"', 'w:val="renamed"'),
    );
    const missing = verifySpikeDocx(buildMinimalDocxZip(entriesObj));
    assert.equal(missing.passed, false);
    assert.deepEqual(missing.missingTags, ["n_body"]);
  });

  test("isAllowedMicrosoftDownloadUrl accepts HTTPS Microsoft hosts and rejects untrusted hosts", () => {
    for (const ok of [
      "https://graph.microsoft.com/v1.0/me/drive/items/abc/content",
      "https://contoso-my.sharepoint.com/personal/alice/_layouts/15/download.aspx",
      "https://public.am.files.1drv.com/y4m...",
      "https://my.microsoftpersonalcontent.com/personal/123/_layouts/15/download.aspx",
      "https://eastus1-mediap.svc.ms/transform/thumbnail",
    ]) {
      assert.equal(isAllowedMicrosoftDownloadUrl(ok), true, ok);
    }
    for (const bad of [
      "http://graph.microsoft.com/v1.0/me/drive",
      "https://user:pass@graph.microsoft.com/v1.0/me/drive",
      "https://graph.microsoft.com:8443/v1.0/me/drive",
      "https://evil.example.com/file.docx",
      "https://graph.microsoft.com.evil.com/file.docx",
      "not-a-url",
    ]) {
      assert.equal(isAllowedMicrosoftDownloadUrl(bad), false, bad);
    }
  });
});
