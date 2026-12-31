import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isProviderFileId } from "@/lib/content/ids";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { isMediaId, isSafeId } from "@/lib/page/types";
import {
  isOneDriveFolderId,
  isOneDriveItemId,
  ONEDRIVE_PROVIDER,
  toSafeMediaId,
} from "./ids";

const MEDIA_PATH = /^\/api\/media\/[A-Za-z0-9_-]{1,200}$/;

describe("lib/onedrive/ids", () => {
  test("exports provider constant", () => {
    assert.equal(ONEDRIVE_PROVIDER, "microsoft");
  });

  test("accepts personal OneDrive IDs with ! and Work/School Graph IDs", () => {
    const valid = [
      "ABC123!456",
      "fixture!012345",
      "01ABCDEFGH23456789IJKLMNOP",
      "item_with-dashes.and.dots",
      "9F8E7D6C5B4A3210!s1234567890abcdef",
    ];
    for (const id of valid) {
      assert.equal(isOneDriveItemId(id), true, `expected item ID to be valid: ${id}`);
      assert.equal(isOneDriveFolderId(id), true, `expected folder ID to be valid: ${id}`);
    }
  });

  test("rejects traversal, separators, whitespace, control chars, empty, and overlong IDs", () => {
    const invalid: unknown[] = [
      "",
      ".",
      "..",
      "foo..bar",
      "../secret",
      "folder/item",
      "folder\\item",
      "has space",
      "has\ttab",
      "has\nnewline",
      "ctrl\x00char",
      "ctrl\x1fchar",
      "del\x7fchar",
      "a".repeat(201),
      "bad?query",
      "bad#hash",
      null,
      undefined,
      123,
    ];
    for (const value of invalid) {
      assert.equal(isOneDriveItemId(value), false, `expected item ID to be rejected: ${String(value)}`);
      assert.equal(isOneDriveFolderId(value), false, `expected folder ID to be rejected: ${String(value)}`);
    }
  });

  test("toSafeMediaId is deterministic and satisfies isMediaId and MEDIA_PATH", () => {
    const a1 = toSafeMediaId("fixture!012345", "media/image-3.png");
    const a2 = toSafeMediaId("fixture!012345", "media/image-3.png");
    const b = toSafeMediaId("fixture!012345", "media/image-4.png");
    const c = toSafeMediaId("other!999", "media/image-3.png");

    assert.equal(a1, a2);
    assert.notEqual(a1, b);
    assert.notEqual(a1, c);
    assert.match(a1, /^od_[a-f0-9]{24}$/);
    assert.equal(isMediaId(a1), true);
    assert.match(`/api/media/${a1}`, MEDIA_PATH);
  });

  test("Personal OneDrive ! IDs remain rejected by Google isSafeId and isProviderFileId", () => {
    const personalId = "ABC123!456";
    assert.equal(isOneDriveItemId(personalId), true);
    assert.equal(isSafeId(personalId), false);
    assert.equal(isProviderFileId(GOOGLE_PROVIDER, personalId), false);
  });
});
