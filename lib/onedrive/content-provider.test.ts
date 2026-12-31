import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { isMediaId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";
import { createMockOneDriveClient } from "./client";
import { mapOneDriveError, oneDriveContentProvider } from "./content-provider";
import { buildMinimalDocxZip, readZipEntries } from "./docx";

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1Jr" +
    "AAAAGUlEQVQokWPwd3tKEmIY1eA2Gkr+wzVpAABe7noQqQ0f8gAAAABJRU5ErkJggg==",
  "base64",
);

function generateSpikeFixtureDocx(): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "pf-od-test-"));
  const outPath = join(dir, "fixture.docx");
  try {
    try {
      execFileSync("python3", ["tests/spikes/onedrive_docx.py", "--output", outPath], {
        stdio: "pipe",
      });
      return new Uint8Array(readFileSync(outPath));
    } catch {
      // Fallback if python3 is unavailable in the environment.
      const enc = new TextEncoder();
      return buildMinimalDocxZip({
        "word/document.xml": enc.encode(
          `<?xml version="1.0" encoding="utf-8"?>` +
            `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
            `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
            `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
            `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
            `<w:body>` +
            `<w:sdt><w:sdtPr><w:tag w:val="n_heading-v1"/></w:sdtPr><w:sdtContent><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Stable &lt;title&gt; &amp; text</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
            `<w:sdt><w:sdtPr><w:tag w:val="n_body"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>A plain paragraph.</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
            `<w:sdt><w:sdtPr><w:tag w:val="n_image"/></w:sdtPr><w:sdtContent><w:p><w:r><w:drawing><wp:inline><wp:docPr id="3" name="Picture 3" descr="Square &amp; sample"/><a:graphic><a:graphicData><a:blip r:embed="rIdImage3"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:sdtContent></w:sdt>` +
            `</w:body></w:document>`,
        ),
        "word/_rels/document.xml.rels": enc.encode(
          `<?xml version="1.0" encoding="utf-8"?>` +
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
            `<Relationship Id="rIdImage3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image-3.png"/>` +
            `</Relationships>`,
        ),
        "word/media/image-3.png": new Uint8Array(SAMPLE_PNG),
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("lib/onedrive/content-provider", () => {
  test("listPages, metadata, readPage, and readMedia round-trip the spike DOCX fixture", async () => {
    const docxBytes = generateSpikeFixtureDocx();
    const itemId = "fixture!012345";
    const client = createMockOneDriveClient([
      {
        id: itemId,
        name: "Fixture Page.docx",
        bytes: docxBytes,
        eTag: '"etag-initial-1"',
        modifiedTime: "2026-12-20T00:00:00.000Z",
        parentId: "folder!root",
      },
    ]);
    const provider = oneDriveContentProvider(client);

    const listed = await provider.listPages("tok-secret", ["folder!root"]);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].fileId, itemId);
    assert.equal(listed[0].path, "fixture-page");
    assert.equal(listed[0].revisionId, '"etag-initial-1"');

    const meta = await provider.metadata("tok-secret", itemId);
    assert.equal(meta.revisionId, '"etag-initial-1"');
    assert.equal(meta.modifiedTime, "2026-12-20T00:00:00.000Z");
    assert.equal(meta.modifiedBy, null);

    const result = await provider.readPage("tok-secret", itemId);
    assert.equal(result.revisionId, '"etag-initial-1"');
    assert.equal(result.title, "Stable <title> & text");
    assert.equal(result.page.path, "stable-title-text");
    assert.equal(result.pendingSuggestions, 0);

    const children = result.page.sections[0].children;
    assert.equal(children.length, 3);

    assert.deepEqual(children[0], {
      kind: "prose",
      id: "n_heading-v1",
      tag: "h1",
      text: "Stable <title> & text",
    });
    assert.deepEqual(children[1], {
      kind: "prose",
      id: "n_body",
      tag: "p",
      text: "A plain paragraph.",
    });

    const imgNode = children[2];
    assert.equal(imgNode.kind, "prose");
    assert.equal(imgNode.id, "n_image");
    assert.equal(imgNode.tag, "img");
    assert.ok(imgNode.image);
    assert.equal(imgNode.image.alt, "Square & sample");
    assert.equal(isMediaId(imgNode.image.driveFileId), true);

    const media = await result.readMedia(imgNode.image.driveFileId);
    assert.ok(media);
    assert.equal(media.mime, "image/png");
    assert.deepEqual(Buffer.from(media.bytes), SAMPLE_PNG);

    const viaProvider = await provider.readMedia("tok-secret", itemId)(imgNode.image.driveFileId);
    assert.ok(viaProvider);
    assert.deepEqual(Buffer.from(viaProvider.bytes), SAMPLE_PNG);

    const missing = await result.readMedia("od_000000000000000000000000");
    assert.equal(missing, null);
  });

  test("rejects zip-slip paths in DOCX archives", () => {
    const malicious = buildMinimalDocxZip({
      "word/document.xml": new TextEncoder().encode("<w:document/>"),
    });
    // Sanity check valid archive parses
    assert.ok(readZipEntries(malicious).has("word/document.xml"));
    // Builder rejects traversal paths directly
    assert.throws(
      () => buildMinimalDocxZip({ "../evil.txt": new TextEncoder().encode("x") }),
      /zip-slip|unsafe/i,
    );
  });

  test("enforces If-Match ETag (412) and locked (423) and maps both to ServiceError conflict", async () => {
    const docxBytes = generateSpikeFixtureDocx();
    const itemId = "ABC123!456";
    const client = createMockOneDriveClient([
      { id: itemId, name: "Doc.docx", bytes: docxBytes, eTag: '"v1"' },
    ]);

    // Matching ETag succeeds and bumps ETag
    const updated = await client.uploadContent("tok", itemId, docxBytes, '"v1"');
    assert.notEqual(updated.eTag, '"v1"');

    // Simulate external edit; stale ETag fails with (412)
    client.simulateExternalEdit(itemId, docxBytes);
    await assert.rejects(
      () => client.uploadContent("tok", itemId, docxBytes, updated.eTag),
      (err: unknown) => {
        assert.match(String(err), /\(412\)/);
        const mapped = mapOneDriveError(err, "upload failed", "tok");
        assert.ok(mapped instanceof ServiceError);
        assert.equal(mapped.code, "conflict");
        assert.equal(mapped.status, 409);
        return true;
      },
    );

    // Locked item fails with (423)
    const latest = await client.getItemMeta("tok", itemId);
    client.setLocked(itemId, true);
    await assert.rejects(
      () => client.uploadContent("tok", itemId, docxBytes, latest.eTag),
      (err: unknown) => {
        assert.match(String(err), /\(423\)/);
        const mapped = mapOneDriveError(err, "upload failed", "tok");
        assert.ok(mapped instanceof ServiceError);
        assert.equal(mapped.code, "conflict");
        assert.equal(mapped.status, 409);
        return true;
      },
    );
  });

  test("falls back to filename without .docx when a DOCX has no h1 (#450)", async () => {
    const enc = new TextEncoder();
    const bytes = buildMinimalDocxZip({
      "word/document.xml": enc.encode(
        `<?xml version="1.0" encoding="utf-8"?>` +
          `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
          `<w:body><w:sdt><w:sdtPr><w:tag w:val="n_p1"/></w:sdtPr>` +
          `<w:sdtContent><w:p><w:r><w:t>Body only.</w:t></w:r></w:p></w:sdtContent></w:sdt></w:body></w:document>`,
      ),
    });
    const client = createMockOneDriveClient([
      { id: "nohead!01", name: "My Notes.docx", bytes, eTag: '"e1"' },
    ]);
    const provider = oneDriveContentProvider(client);
    const result = await provider.readPage("tok", "nohead!01");
    assert.equal(result.page.path, "my-notes");
  });
});
