import { createId } from "@/lib/page/types";
import type { Block, Page, Prose, Section } from "@/lib/page/types";

export function prose(tag: Prose["tag"], text?: string, extra?: Partial<Omit<Prose, "kind" | "id" | "tag" | "text">>): Prose {
  return {
    kind: "prose",
    id: createId("n"),
    tag,
    ...(text !== undefined ? { text } : {}),
    ...extra,
  };
}

export function image(driveFileId: string, alt: string): Prose {
  return prose("img", undefined, { image: { driveFileId, alt } });
}

export function section(children: Section["children"], style: string[] = []): Section {
  return { id: createId("s"), style, children };
}

export function page(fileId: string, title: string, sections: Section[], metadata: Record<string, string> = {}): Page {
  return {
    fileId,
    revisionId: "r1",
    path: fileId,
    metadata: { title, ...metadata },
    sections,
  };
}

export function block(name: string, options: string[], rows: Block["rows"]): Block {
  return { kind: "block", id: createId("n"), name, options, rows };
}

export function cell(...children: Prose[]) {
  return { id: createId("c"), children };
}
