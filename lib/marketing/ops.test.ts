import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyOps } from "@/lib/page/ops";
import { FIRST_SECTION_ID } from "@/lib/page/parse";
import type { Page } from "@/lib/page/types";
import { opsToFillPage, pageHasSeedContent } from "./ops";
import { marketingPages } from "./pages";

function emptyPage(): Page {
  return { fileId: "doc", revisionId: "r1", path: "index", metadata: {}, sections: [{ id: FIRST_SECTION_ID, style: [], children: [] }] };
}

describe("marketing seed ops", () => {
  test("opsToFillPage writes every marketing page onto an empty Doc", () => {
    for (const target of marketingPages()) {
      const filled = applyOps(emptyPage(), opsToFillPage(emptyPage(), target));
      assert.equal(filled.sections.length, target.sections.length, target.path);
      assert.equal(pageHasSeedContent(filled, target), true, target.path);
      const headings = filled.sections.flatMap((section) => section.children).filter((node) => node.kind === "prose" && node.tag === "h1");
      assert.ok(headings.length >= 1, target.path);
    }
  });
});
