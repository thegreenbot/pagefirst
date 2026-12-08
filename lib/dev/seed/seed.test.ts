import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { countSuggestions } from "@/lib/google/suggestions";
import { parseDocument } from "@/lib/page/parse";
import { MockDocs } from "@/lib/dev/mock-docs";
import { resetDevMock } from "@/lib/dev/reset";
import { pageToDoc, seedMockLibrary, seedSpecs } from "./index";

afterEach(() => {
  resetDevMock();
});

describe("mock seed library", () => {
  test("seed specs cover both bundled themes' every-block fixtures and the edge cases", () => {
    const specs = seedSpecs();
    const ids = specs.map((s) => s.page.fileId);
    assert.ok(ids.includes("default-every-block"));
    assert.ok(ids.includes("editorial-every-block"));
    assert.ok(ids.includes("default-about"));
    assert.ok(ids.includes("editorial-about"));
    for (const need of [
      "seed-columns-layout",
      "seed-images",
      "seed-long-text",
      "seed-empty",
      "seed-many-sections",
      "seed-rtl",
      "seed-marks-and-links",
      "seed-suggestions",
      "seed-drift",
    ]) {
      assert.ok(ids.includes(need), need);
    }
    assert.equal(specs.filter((s) => s.suggest).length, 1);
    assert.equal(specs.filter((s) => s.drift).length, 1);
  });

  test("pageToDoc round-trips through the mock and the parser for ordinary seeds", async () => {
    const mock = new MockDocs();
    for (const spec of seedSpecs()) {
      if (spec.suggest || spec.drift) continue;
      const id = mock.load(pageToDoc(spec.page), { id: spec.page.fileId });
      const page = parseDocument(await mock.client().fetchDocument("t", id));
      assert.equal(page.fileId, spec.page.fileId);
      assert.ok(page.sections.length >= 1, spec.page.fileId);
    }
  });

  test("loading the library yields a rich list with suggestions and drift", async () => {
    const mock = new MockDocs();
    seedMockLibrary(mock);
    const files = await mock.client().listDocuments("t");
    assert.ok(files.length >= 15, `expected a rich library, got ${files.length}`);
    assert.ok(files.some((f) => f.id === "default-every-block"));
    assert.ok(files.some((f) => f.id === "editorial-every-block"));

    const suggested = await mock.client().fetchDocument("t", "seed-suggestions");
    assert.ok(countSuggestions(suggested) >= 1);

    assert.ok(mock.driftOf("seed-drift"));
    assert.equal(mock.driftOf("seed-empty"), null);

    const columns = parseDocument(await mock.client().fetchDocument("t", "seed-columns-layout"));
    const block = columns.sections.flatMap((s) => s.children).find((c) => c.kind === "block" && c.name === "columns");
    assert.ok(block && block.kind === "block");
    assert.ok(block.options.includes("cols-70-30"));
    assert.ok(block.options.includes("order-2-1"));
    assert.ok(block.options.includes("stack-1-2"));
  });

  test("every-block pages include each theme's declared blocks", async () => {
    const mock = new MockDocs();
    seedMockLibrary(mock);
    for (const id of ["default-every-block", "editorial-every-block"]) {
      const page = parseDocument(await mock.client().fetchDocument("t", id));
      const names = page.sections
        .flatMap((s) => s.children)
        .filter((c) => c.kind === "block")
        .map((c) => (c.kind === "block" ? c.name : ""));
      for (const need of ["hero", "columns", "cards"]) assert.ok(names.includes(need), `${id} missing ${need}`);
    }
  });
});
