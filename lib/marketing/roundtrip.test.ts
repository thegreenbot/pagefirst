import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { googleContentProvider } from "@/lib/google/content-provider";
import { MockDocs } from "@/lib/dev/mock-docs";
import { parseDocument } from "@/lib/page/parse";
import { renderPageHtml } from "@/lib/page/render";
import { pageToDoc } from "@/lib/dev/seed/to-doc";
import { marketingPages } from "./pages";
import { HOSTED_CONTACT } from "./pricing";

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);
}

function visible(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("marketing content round-trip (#355)", () => {
  test("pageToDoc preserves headings, lists, mailto and relative links through renderPageHtml", () => {
    for (const page of marketingPages()) {
      const parsed = parseDocument(pageToDoc(page), page.path);
      const html = renderPageHtml(parsed, "publish").html;
      const text = visible(html);
      for (const section of page.sections) {
        for (const node of section.children) {
          if (node.kind !== "prose") continue;
          if (node.tag === "h1" || node.tag === "h2" || node.tag === "h3") {
            assert.match(text, new RegExp(node.text!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
          }
          if (node.tag === "ul" || node.tag === "ol") {
            for (const item of node.items ?? []) assert.ok(text.includes(item), item);
          }
          for (const mark of node.marks ?? []) {
            if (mark.type === "link" && mark.href) assert.ok(hrefs(html).includes(mark.href), `${page.path} missing ${mark.href}`);
          }
        }
      }
    }
  });

  test("Docs write, read and render keep /, /pricing and /docs links", async () => {
    const mock = new MockDocs();
    mock.putFolder({ id: "mockfolder_mkt001", name: "pagefirst.io" });
    const google = googleContentProvider(mock.client());
    for (const target of marketingPages()) {
      const created = await google.createPage!("t", target.path, "mockfolder_mkt001");
      const adopted = await google.adoptPage!("t", created.fileId);
      const sectionOps = target.sections.slice(1).map((section, offset) => ({ op: "insertSection" as const, index: offset + 1, id: section.id }));
      let page = adopted.page;
      if (sectionOps.length > 0) {
        page = await google.commitOps!("t", created.fileId, page.revisionId, sectionOps, { sub: "owner", requestId: "rt" });
      }
      let written = page;
      for (let index = 0; index < target.sections.length; index += 1) {
        for (let at = 0; at < target.sections[index]!.children.length; at += 1) {
          const live = await google.readPage("t", created.fileId);
          const liveSectionId = live.page.sections[index]!.id;
          const node = target.sections[index]!.children[at]!;
          const op =
            node.kind === "prose"
              ? { op: "insertProse" as const, sectionId: liveSectionId, index: at, node: structuredClone(node) }
              : { op: "insertBlock" as const, sectionId: liveSectionId, index: at, block: structuredClone(node) };
          written = await google.commitOps!("t", created.fileId, live.page.revisionId, [op], { sub: "owner", requestId: "rt" });
        }
      }
      const read = await google.readPage("t", created.fileId);
      const html = renderPageHtml({ ...read.page, path: target.path }, "publish").html;
      const text = visible(html);
      assert.equal(written.path, target.path);
      if (target.path === "index") {
        assert.ok(hrefs(html).includes("/library"));
        assert.ok(hrefs(html).includes("/pricing"));
        assert.ok(hrefs(html).includes("/docs"));
        assert.match(text, /How it works/);
        assert.match(text, /Who it is for/);
      }
      if (target.path === "pricing") {
        assert.ok(hrefs(html).includes(`mailto:${HOSTED_CONTACT}`));
        assert.match(text, /Pricing/);
      }
      if (target.path === "docs") {
        assert.ok(hrefs(html).includes("/library"));
        assert.match(text, /Getting started on the hosted service/);
        assert.match(text, /Open the editor and sign in with Google/);
      }
    }
  });
});
