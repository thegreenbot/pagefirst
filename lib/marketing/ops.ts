import { FIRST_SECTION_ID } from "@/lib/page/parse";
import type { Node, Op, Page, Section } from "@/lib/page/types";

/**
 * Ops that replace a Doc's current page with `target` through the live commit
 * path. Used by the one-time marketing seed (#355): a freshly created Doc is
 * empty, so the seed writes headings, paragraphs, lists, blocks and link marks
 * as insert ops rather than rewriting the file outside the editor.
 */

function cloneNode(node: Node): Node {
  return structuredClone(node);
}

function insertNode(sectionId: string, index: number, node: Node): Op {
  if (node.kind === "prose") return { op: "insertProse", sectionId, index, node: cloneNode(node) as Extract<Node, { kind: "prose" }> };
  return { op: "insertBlock", sectionId, index, block: cloneNode(node) as Extract<Node, { kind: "block" }> };
}

function fillSection(sectionId: string, section: Section): Op[] {
  return section.children.map((node, index) => insertNode(sectionId, index, node));
}

/** True when the parsed page already holds the seed's visible text, so a retry can skip rewriting. */
export function pageHasSeedContent(page: Page, target: Page): boolean {
  const textOf = (value: Page) =>
    value.sections
      .flatMap((section) =>
        section.children.flatMap((node) => {
          if (node.kind === "prose") return [node.text ?? "", ...(node.items ?? [])];
          return node.rows.flatMap((row) => row.flatMap((cell) => cell.children.flatMap((child) => [child.text ?? "", ...(child.items ?? [])])));
        }),
      )
      .join("\n");
  const wanted = textOf(target).trim();
  return wanted.length > 0 && textOf(page).includes(wanted.slice(0, Math.min(40, wanted.length)));
}

/**
 * Turns `current` into `target`: drop leftover nodes, keep the first section,
 * add any extra sections, then insert every target node in order.
 */
export function opsToFillPage(current: Page, target: Page): Op[] {
  const ops: Op[] = [];
  for (const section of current.sections) {
    for (const child of [...section.children].reverse()) {
      ops.push({ op: "removeNode", nodeId: child.id });
    }
  }
  const firstId = current.sections[0]?.id ?? FIRST_SECTION_ID;
  // Extra sections are inserted first by the seed writer, which then fills
  // whatever ids the Doc assigned. This helper still emits the requested ids
  // for applyOps tests that never round-trip through Docs.
  target.sections.forEach((section, index) => {
    const sectionId = index === 0 ? firstId : section.id;
    if (index > 0) ops.push({ op: "insertSection", index, id: sectionId });
    ops.push(...fillSection(sectionId, section));
  });
  return ops;
}
