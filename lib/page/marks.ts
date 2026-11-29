/**
 * Inline formatting (#227): bold, italic and links over a paragraph's text.
 * Offsets are UTF-16 code units into `Prose.text`, end exclusive.
 */
import type { Mark } from "@/lib/page/types";

export const MAX_MARKS = 500;
const MAX_HREF = 2_000;
const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;

/** Links only to web, mail and page-relative targets. Never `javascript:` or `data:`. */
export function safeHref(href: unknown): href is string {
  return typeof href === "string" && href.length > 0 && href.length <= MAX_HREF && SAFE_HREF.test(href) && !/[\u0000-\u001f\s]/.test(href);
}

function sameKind(a: Mark, b: Mark): boolean {
  return a.type === b.type && (a.href ?? "") === (b.href ?? "");
}

/** Clamps to the text, drops empty or invalid marks, and merges touching marks of one kind. */
export function normalizeMarks(text: string, marks: readonly Mark[] | undefined): Mark[] {
  const clean: Mark[] = [];
  for (const mark of marks ?? []) {
    const start = Math.max(0, Math.min(text.length, Math.floor(mark.start)));
    const end = Math.max(0, Math.min(text.length, Math.floor(mark.end)));
    if (end <= start) continue;
    if (mark.type === "link") {
      if (!safeHref(mark.href)) continue;
      clean.push({ type: "link", start, end, href: mark.href });
    } else if (mark.type === "bold" || mark.type === "italic") {
      clean.push({ type: mark.type, start, end });
    }
  }
  clean.sort((a, b) => a.start - b.start || a.end - b.end || a.type.localeCompare(b.type));
  const merged: Mark[] = [];
  for (const mark of clean) {
    const prev = merged.findLast((m) => sameKind(m, mark));
    if (prev && mark.start <= prev.end) prev.end = Math.max(prev.end, mark.end);
    else merged.push({ ...mark });
  }
  return merged.sort((a, b) => a.start - b.start || a.end - b.end || a.type.localeCompare(b.type));
}

export function sameMarks(text: string, a: readonly Mark[] | undefined, b: readonly Mark[] | undefined): boolean {
  return JSON.stringify(normalizeMarks(text, a)) === JSON.stringify(normalizeMarks(text, b));
}

/** The paragraph's HTML: text escaped, marks as <a>, <strong>, <em>. */
export function marksToHtml(text: string, marks: readonly Mark[] | undefined, escape: (value: string) => string): string {
  const list = normalizeMarks(text, marks);
  if (list.length === 0) return escape(text);
  const cuts = new Set<number>([0, text.length]);
  for (const mark of list) {
    cuts.add(mark.start);
    cuts.add(mark.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const pieces: { html: string; href: string | null }[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const from = points[i]!;
    const to = points[i + 1]!;
    let piece = escape(text.slice(from, to));
    const active = list.filter((mark) => mark.start <= from && mark.end >= to);
    if (active.some((mark) => mark.type === "italic")) piece = `<em>${piece}</em>`;
    if (active.some((mark) => mark.type === "bold")) piece = `<strong>${piece}</strong>`;
    pieces.push({ html: piece, href: active.find((mark) => mark.type === "link")?.href ?? null });
  }
  // Neighbouring pieces of one link share a single <a>.
  let html = "";
  for (let i = 0; i < pieces.length; ) {
    const href = pieces[i]!.href;
    let j = i;
    let inner = "";
    while (j < pieces.length && pieces[j]!.href === href) inner += pieces[j++]!.html;
    html += href === null ? inner : `<a href="${escape(href)}">${inner}</a>`;
    i = j;
  }
  return html;
}
