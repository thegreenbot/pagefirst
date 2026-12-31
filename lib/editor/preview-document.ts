/**
 * The editor preview (#55). The theme engine's `mode: "edit"` output runs in an
 * iframe with `sandbox="allow-scripts"` and no `allow-same-origin`, so it has an
 * opaque origin: theme code inside cannot read the editor's cookies, storage or
 * DOM. A small bridge script talks to the editor with postMessage, keyed by the
 * `data-pf-id` attributes the engine adds in edit mode.
 *
 * No Node imports: the editor builds this document in the browser.
 */

import type { Box, NodeRect } from "@/lib/editor/insertion-slots";
import { MAX_MARKS, normalizeMarks, safeHref } from "@/lib/page/marks";
import type { Mark } from "@/lib/page/types";

/** iframe sandbox tokens. Never add allow-same-origin: it would give theme code the app's origin. */
export const PREVIEW_SANDBOX = "allow-scripts";

const MEDIA_PATH = /^\/api\/media\/[A-Za-z0-9_-]{1,200}$/;

export function isMediaPath(value: unknown): value is string {
  return typeof value === "string" && MEDIA_PATH.test(value);
}

const MAX_RECTS = 3000;

function parseRects(value: unknown): NodeRect[] | null {
  if (!Array.isArray(value) || value.length > MAX_RECTS) return null;
  const rects: NodeRect[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || item.id.length === 0 || item.id.length > 200) return null;
    const { top, bottom, left, right } = item;
    if (![top, bottom, left, right].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    const rect: NodeRect = { id: item.id, top: top as number, bottom: bottom as number, left: left as number, right: right as number };
    if (Array.isArray(item.cells)) {
      const cells: Box[] = [];
      for (const cell of item.cells.slice(0, 12)) {
        if (!isRecord(cell) || ![cell.top, cell.bottom, cell.left, cell.right].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
        cells.push({ top: cell.top as number, bottom: cell.bottom as number, left: cell.left as number, right: cell.right as number });
      }
      if (cells.length > 0) rect.cells = cells;
    }
    rects.push(rect);
  }
  return rects;
}

/** Marks from the frame are untrusted: keep only well-formed ones, with safe links. */
function parseMarks(value: unknown, text: string): Mark[] {
  if (!Array.isArray(value)) return [];
  const marks: Mark[] = [];
  for (const item of value.slice(0, MAX_MARKS)) {
    if (!isRecord(item) || typeof item.start !== "number" || typeof item.end !== "number") continue;
    if (!Number.isFinite(item.start) || !Number.isFinite(item.end)) continue;
    if (item.type !== "bold" && item.type !== "italic" && item.type !== "link") continue;
    marks.push({ type: item.type, start: item.start, end: item.end, ...(typeof item.href === "string" ? { href: item.href } : {}) });
  }
  return normalizeMarks(text, marks);
}

/** Messages from the preview to the editor. */
export type FromPreview =
  | { pf: 1; type: "ready" }
  | { pf: 1; type: "select"; id: string }
  /** Hovered component id under a fine pointer, or null when over empty canvas. */
  | { pf: 1; type: "hover"; id: string | null }
  | { pf: 1; type: "text"; id: string; text: string; marks: Mark[] }
  | { pf: 1; type: "height"; height: number }
  /** Boxes of the tagged elements, for the editor's insertion points (#226). */
  | { pf: 1; type: "layout"; rects: NodeRect[] }
  /** Caret or selection inside editable text: its box and the formatting there (#227). `id` is null when nothing is being edited. */
  | { pf: 1; type: "selection"; id: string | null; top: number; bottom: number; left: number; right: number; collapsed: boolean; bold: boolean; italic: boolean; link: string | null }
  /** Pointer position in the frame, or null once it leaves (reveals the nearest insertion point). */
  | { pf: 1; type: "pointer"; y: number | null; x?: number | null }
  | { pf: 1; type: "image"; src: string }
  /** Author pressed Mod+K while editing; the host should open the link field. */
  | { pf: 1; type: "shortcut"; cmd: "link" }
  /** A link in the page was clicked; the editor decides where it goes (#412). `href` is the raw attribute. */
  | { pf: 1; type: "navigate"; href: string };

/** Messages from the editor to the preview. */
export type ToPreview =
  | { pf: 1; type: "hello" }
  /** Format the text being edited in `id`: toggle bold or italic, or set (string) or remove (null) a link. */
  | { pf: 1; type: "format"; id: string; cmd: "bold" | "italic" | "focus" }
  | { pf: 1; type: "format"; id: string; cmd: "link"; href: string | null }
  | { pf: 1; type: "render"; html: string }
  /** A theme was re-read (#266). Applied even while a paragraph is focused, unlike "render". */
  | { pf: 1; type: "theme"; html: string }
  | { pf: 1; type: "select"; id: string | null; focus?: boolean; ancestorId?: string | null }
  /** Highlight hovered component and optional wrapping organism from the host overlay. */
  | { pf: 1; type: "hover"; id: string | null; containerId?: string | null }
  | { pf: 1; type: "image"; src: string; blob: Blob }
  /** New token CSS (#57): swapped into the tokens <style> without a render. */
  | { pf: 1; type: "tokens"; css: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Checks a message's shape. The caller must also check that it came from the preview frame. */
export function parseFromPreview(data: unknown): FromPreview | null {
  if (!isRecord(data) || data.pf !== 1) return null;
  switch (data.type) {
    case "ready":
      return { pf: 1, type: "ready" };
    case "select":
      return typeof data.id === "string" && data.id.length <= 200 ? { pf: 1, type: "select", id: data.id } : null;
    case "hover":
      if (data.id === null) return { pf: 1, type: "hover", id: null };
      return typeof data.id === "string" && data.id.length > 0 && data.id.length <= 200 ? { pf: 1, type: "hover", id: data.id } : null;
    case "text":
      if (!(typeof data.id === "string" && data.id.length <= 200 && typeof data.text === "string" && data.text.length <= 20_000)) return null;
      return { pf: 1, type: "text", id: data.id, text: data.text, marks: parseMarks(data.marks, data.text) };
    case "height":
      return typeof data.height === "number" && Number.isFinite(data.height)
        ? { pf: 1, type: "height", height: Math.max(0, Math.min(data.height, 100_000)) }
        : null;
    case "selection": {
      if (data.id === null) return { pf: 1, type: "selection", id: null, top: 0, bottom: 0, left: 0, right: 0, collapsed: true, bold: false, italic: false, link: null };
      const nums = [data.top, data.bottom, data.left, data.right];
      if (typeof data.id !== "string" || data.id.length > 200 || !nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
      const link = typeof data.link === "string" && safeHref(data.link) ? data.link : null;
      return {
        pf: 1,
        type: "selection",
        id: data.id,
        top: data.top as number,
        bottom: data.bottom as number,
        left: data.left as number,
        right: data.right as number,
        collapsed: data.collapsed === true,
        bold: data.bold === true,
        italic: data.italic === true,
        link,
      };
    }
    case "pointer": {
      if (data.y === null) return { pf: 1, type: "pointer", y: null };
      if (typeof data.y !== "number" || !Number.isFinite(data.y)) return null;
      if (data.x === undefined) return { pf: 1, type: "pointer", y: data.y };
      if (data.x === null) return { pf: 1, type: "pointer", y: data.y, x: null };
      return typeof data.x === "number" && Number.isFinite(data.x) ? { pf: 1, type: "pointer", y: data.y, x: data.x } : null;
    }
    case "layout": {
      const rects = parseRects(data.rects);
      return rects ? { pf: 1, type: "layout", rects } : null;
    }
    case "image":
      return isMediaPath(data.src) ? { pf: 1, type: "image", src: data.src } : null;
    case "navigate":
      return typeof data.href === "string" && data.href.length > 0 && data.href.length <= 2000 ? { pf: 1, type: "navigate", href: data.href } : null;
    case "shortcut":
      return data.cmd === "link" ? { pf: 1, type: "shortcut", cmd: "link" } : null;
    default:
      return null;
  }
}

/**
 * Media is served with Cross-Origin-Resource-Policy: same-origin, which an
 * opaque-origin frame cannot load. The bridge asks the editor for the bytes
 * and shows them from a blob: URL instead.
 */
export function deferMedia(html: string): string {
  return html.replace(/<img src="(\/api\/media\/[^"]*)"/g, '<img data-pf-src="$1"');
}

const THEME_ISSUE_STYLE = "font:14px/1.45 ui-sans-serif,system-ui,sans-serif;color:#1c1915;background:#f4e4c8;padding:0.75rem 1rem;margin:0;white-space:pre-wrap";

/** Text from a theme error is untrusted: a broken theme.json must not become markup. */
export function escapePreviewText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Puts a check-finding note at the top of the preview document. */
export function injectThemeIssues(html: string, issues: string): string {
  const note = issues.trim();
  if (!note) return html;
  const alert = `<div role="alert" data-pf-theme-error style="${THEME_ISSUE_STYLE}">${escapePreviewText(note)}</div>`;
  const body = /<body[^>]*>/i.exec(html);
  if (!body) return alert + html;
  const at = body.index + body[0].length;
  return html.slice(0, at) + alert + html.slice(at);
}

/**
 * HTML the preview applies when a theme-changed signal arrives. A parse or
 * manifest error replaces the page so the frame is not blank.
 */
export function themeSignalHtml(html: string, error: string | null, issues = ""): string {
  const message = error?.trim() ?? "";
  if (message) {
    return `<!DOCTYPE html><html><head></head><body><p role="alert" data-pf-theme-error style="${THEME_ISSUE_STYLE}">${escapePreviewText(message)}</p></body></html>`;
  }
  return injectThemeIssues(deferMedia(html), issues);
}

/** Outlines and empty-node affordances. Editor only; never published. */
const EDITOR_STYLE = `[data-pf-id]{cursor:default}
[contenteditable]{cursor:text;outline:none}
[contenteditable]:empty{min-height:1.4em;outline:1px dashed #b9ad97}
.columns>div:empty{min-height:3rem}
@media (hover:hover){.section > [data-pf-id]:hover:not([data-pf-hover]):not([data-pf-hover-container]):not([data-pf-selected]){outline:1px dashed rgba(26,71,56,0.35);outline-offset:2px}}
[data-pf-ancestor]:not([data-pf-selected]){outline:1px dashed rgba(26,71,56,0.32);outline-offset:4px}
[data-pf-hover-container]:not([data-pf-selected]):not([data-pf-hover]){outline:1px dashed rgba(26,71,56,0.42);outline-offset:4px}
[data-pf-hover]:not([data-pf-selected]){outline:1.5px dashed rgba(26,71,56,0.85);outline-offset:2px}
[data-pf-selected]{outline:2px solid #1a4738!important;outline-offset:2px}
img[data-pf-src]:not([src]){min-height:6rem;background:#ebe4d6}`;

/** Runs inside the sandboxed frame. Plain ES2017, no imports. */
export const BRIDGE_SOURCE = `(() => {
  const host = window.parent;
  const disableLinks = document.currentScript.hasAttribute("data-pf-disable-links");
  const post = (msg) => host.postMessage(Object.assign({ pf: 1 }, msg), "*");
  // Until the editor says hello its listener may not exist yet (the frame is
  // server-rendered and can load before the editor hydrates), so hold messages.
  let connected = false;
  const queue = [];
  const send = (msg) => (connected ? post(msg) : queue.push(msg));
  const blobs = new Map();
  let pending = null;
  let selected = null;
  let ancestor = null;
  let hovered = null;
  let hoverContainer = null;
  let lastReportedHover = null;
  const TEXT = /^(H1|H2|H3|H4|P)$/;
  const editable = (el) => !!el && el.nodeType === 1 && TEXT.test(el.tagName) && el.hasAttribute("data-pf-id");
  const isSection = (el) => !!el && el.classList && el.classList.contains("section");
  const SAFE = /^(https?:\\/\\/|mailto:|\\/(?!\\/)|#)/i;
  // Reads the paragraph's text and its bold, italic and link ranges back out of the DOM.
  const serialize = (root) => {
    let text = "";
    const marks = [];
    const walk = (node, active) => {
      if (node.nodeType === 3) { text += node.nodeValue.replace(/[\\r\\n]+/g, " "); return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "BR") return;
      const start = text.length;
      const kinds = [];
      const weight = node.style ? node.style.fontWeight : "";
      if (tag === "B" || tag === "STRONG" || weight === "bold" || Number(weight) >= 600) kinds.push({ type: "bold" });
      if (tag === "I" || tag === "EM" || (node.style && node.style.fontStyle === "italic")) kinds.push({ type: "italic" });
      const href = tag === "A" ? node.getAttribute("href") : null;
      if (href && SAFE.test(href)) kinds.push({ type: "link", href });
      for (const child of node.childNodes) walk(child);
      for (const kind of kinds) if (text.length > start) marks.push(Object.assign({ start, end: text.length }, kind));
    };
    for (const child of root.childNodes) walk(child);
    return { text, marks };
  };
  const height = () => {
    send({ type: "height", height: document.documentElement.scrollHeight });
    const rects = [];
    for (const el of document.querySelectorAll("[data-pf-id]")) {
      if (rects.length >= 3000) break;
      const box = el.getBoundingClientRect();
      const rect = { id: el.getAttribute("data-pf-id"), top: box.top + window.scrollY, bottom: box.bottom + window.scrollY, left: box.left, right: box.right };
      // A block's cells are the plain divs inside it, one level down (themes put the cell wrapper there).
      if (el.tagName === "DIV" && el.parentElement && el.parentElement.hasAttribute("data-pf-id")) {
        const cells = [];
        for (const cell of el.children) {
          if (cell.tagName !== "DIV" || cell.hasAttribute("data-pf-id")) continue;
          const c = cell.getBoundingClientRect();
          cells.push({ top: c.top + window.scrollY, bottom: c.bottom + window.scrollY, left: c.left, right: c.right });
        }
        if (cells.length > 0) rect.cells = cells;
      }
      rects.push(rect);
    }
    send({ type: "layout", rects });
  };
  const mark = () => {
    for (const el of document.querySelectorAll("[data-pf-selected]")) el.removeAttribute("data-pf-selected");
    for (const el of document.querySelectorAll("[data-pf-ancestor]")) el.removeAttribute("data-pf-ancestor");
    if (!selected && !ancestor) return;
    for (const el of document.querySelectorAll("[data-pf-id]")) {
      const id = el.getAttribute("data-pf-id");
      if (selected && id === selected) el.setAttribute("data-pf-selected", "");
      if (ancestor && id === ancestor) el.setAttribute("data-pf-ancestor", "");
    }
  };
  const markHover = () => {
    for (const el of document.querySelectorAll("[data-pf-hover]")) el.removeAttribute("data-pf-hover");
    for (const el of document.querySelectorAll("[data-pf-hover-container]")) el.removeAttribute("data-pf-hover-container");
    if (!hovered && !hoverContainer) return;
    for (const el of document.querySelectorAll("[data-pf-id]")) {
      const id = el.getAttribute("data-pf-id");
      if (hovered && id === hovered) el.setAttribute("data-pf-hover", "");
      if (hoverContainer && id === hoverContainer) el.setAttribute("data-pf-hover-container", "");
    }
  };
  const decorate = () => {
    for (const el of document.querySelectorAll("[data-pf-id]")) {
      if (!editable(el)) continue;
      el.contentEditable = "true";
      el.setAttribute("role", "textbox");
      el.setAttribute("aria-multiline", "true");
      el.setAttribute("aria-label", el.tagName.toLowerCase() + " text");
      el.spellcheck = true;
    }
    for (const img of document.querySelectorAll("img[data-pf-src]")) {
      const src = img.getAttribute("data-pf-src");
      if (blobs.has(src)) img.src = blobs.get(src);
      else send({ type: "image", src });
      img.addEventListener("load", height);
    }
    mark();
    markHover();
    height();
  };
  const apply = (html) => {
    const next = new DOMParser().parseFromString(html, "text/html");
    for (const style of document.head.querySelectorAll("style:not(#pf-editor-style)")) style.remove();
    for (const style of next.head.querySelectorAll("style")) document.head.appendChild(document.importNode(style, true));
    document.body.replaceChildren(...[...next.body.childNodes].map((node) => document.importNode(node, true)));
    decorate();
  };
  let frame = 0;
  document.addEventListener("mousemove", (event) => {
    const x = event.clientX + window.scrollX;
    const y = event.clientY + window.scrollY;
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { frame = 0; send({ type: "pointer", x, y }); });
  });
  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const target = event.target instanceof Element ? event.target : null;
    const el = target ? target.closest("[data-pf-id]") : null;
    const nextId = el && !isSection(el) ? el.getAttribute("data-pf-id") : null;
    const parent = nextId && el && el.parentElement ? el.parentElement.closest("[data-pf-id]") : null;
    const nextContainer = parent && !isSection(parent) ? parent.getAttribute("data-pf-id") : null;
    if (nextId !== hovered || nextContainer !== hoverContainer) {
      hovered = nextId;
      hoverContainer = nextContainer;
      markHover();
    }
    if (nextId !== lastReportedHover) {
      lastReportedHover = nextId;
      send({ type: "hover", id: nextId });
    }
  });
  document.documentElement.addEventListener("mouseleave", () => send({ type: "pointer", y: null }));
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target ? target.closest("a") : null;
    if (anchor) {
      // The frame must never navigate itself. Links outside editable text go to the editor (#412);
      // inside editable text the caret wins unless Ctrl or Cmd is held.
      event.preventDefault();
      const href = anchor.getAttribute("href");
      const editing = Boolean(anchor.closest("[contenteditable]"));
      if (!disableLinks && href && (!editing || event.ctrlKey || event.metaKey)) send({ type: "navigate", href });
    }
    const el = target ? target.closest("[data-pf-id]") : null;
    if (el) send({ type: "select", id: el.getAttribute("data-pf-id") });
  });
  document.addEventListener("focusout", (event) => {
    const el = event.target;
    if (!editable(el)) return;
    // The editor answers every text message with a fresh render, so an older deferred one is stale.
    pending = null;
    send({ type: "selection", id: null });
    const out = serialize(el);
    send({ type: "text", id: el.getAttribute("data-pf-id"), text: out.text, marks: out.marks });
  });
  // One paragraph per node: Enter would split it into divs. New paragraphs come from the insertion points.
  let saved = null;
  const report = () => {
    const sel = document.getSelection();
    const el = document.activeElement;
    if (!editable(el) || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) { send({ type: "selection", id: null }); return; }
    const range = sel.getRangeAt(0);
    saved = range.cloneRange();
    let box = range.getBoundingClientRect();
    if (!box.width && !box.height) box = range.getClientRects()[0] || el.getBoundingClientRect();
    const at = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const anchor = at && at.closest ? at.closest("a") : null;
    send({
      type: "selection", id: el.getAttribute("data-pf-id"),
      top: box.top + window.scrollY, bottom: box.bottom + window.scrollY, left: box.left, right: box.right,
      collapsed: range.collapsed, bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic"),
      link: anchor ? anchor.getAttribute("href") : null,
    });
  };
  document.addEventListener("selectionchange", report);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && editable(event.target)) event.preventDefault();
    if (!editable(event.target)) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "b") { event.preventDefault(); document.execCommand("bold"); report(); }
    else if (key === "i") { event.preventDefault(); document.execCommand("italic"); report(); }
    else if (key === "k") { event.preventDefault(); send({ type: "shortcut", cmd: "link" }); }
  });
  // Pasted and dropped content is text only; formatting is applied with the editor's own controls.
  document.addEventListener("paste", (event) => {
    if (!editable(event.target)) return;
    event.preventDefault();
    const text = (event.clipboardData ? event.clipboardData.getData("text/plain") : "").replace(/[\\r\\n]+/g, " ");
    if (text) document.execCommand("insertText", false, text);
  });
  document.addEventListener("drop", (event) => { if (editable(event.target)) event.preventDefault(); });
  window.addEventListener("message", (event) => {
    if (event.source !== host) return;
    const data = event.data;
    if (!data || data.pf !== 1) return;
    if (data.type === "hello") {
      if (connected) return;
      connected = true;
      post({ type: "ready" });
      for (const msg of queue.splice(0)) post(msg);
    } else if (data.type === "theme" && typeof data.html === "string") {
      pending = null;
      apply(data.html);
    } else if (data.type === "render" && typeof data.html === "string") {
      // Never replace the node the author is typing in; apply once they leave it.
      if (editable(document.activeElement)) pending = data.html;
      else apply(data.html);
    } else if (data.type === "image" && typeof data.src === "string" && data.blob instanceof Blob) {
      const url = blobs.get(data.src) || URL.createObjectURL(data.blob);
      blobs.set(data.src, url);
      for (const img of document.querySelectorAll("img[data-pf-src]")) {
        if (img.getAttribute("data-pf-src") === data.src) img.src = url;
      }
    } else if (data.type === "format" && typeof data.id === "string") {
      let el = null;
      for (const candidate of document.querySelectorAll("[data-pf-id]")) {
        if (candidate.getAttribute("data-pf-id") === data.id && editable(candidate)) { el = candidate; break; }
      }
      if (!el) return;
      if (document.activeElement !== el) el.focus();
      if (saved && el.contains(saved.commonAncestorContainer)) {
        const sel = document.getSelection();
        sel.removeAllRanges();
        sel.addRange(saved);
      }
      if (data.cmd === "focus") { /* the selection is already restored */ }
      else if (data.cmd === "bold") document.execCommand("bold");
      else if (data.cmd === "italic") document.execCommand("italic");
      else if (data.cmd === "link") {
        if (data.href === null) document.execCommand("unlink");
        else if (typeof data.href === "string" && SAFE.test(data.href)) document.execCommand("createLink", false, data.href);
      }
      report();
    } else if (data.type === "tokens" && typeof data.css === "string") {
      const style = document.querySelector("style[data-pf-tokens]");
      if (style) style.textContent = data.css;
      height();
    } else if (data.type === "select") {
      selected = typeof data.id === "string" ? data.id : null;
      ancestor = typeof data.ancestorId === "string" ? data.ancestorId : null;
      mark();
      if (editable(document.activeElement) && document.activeElement.getAttribute("data-pf-id") !== selected) {
        document.activeElement.blur();
      }
      if (data.focus && selected) {
        for (const el of document.querySelectorAll("[data-pf-id]")) {
          if (el.getAttribute("data-pf-id") === selected && editable(el)) { el.focus(); break; }
        }
      }
    } else if (data.type === "hover") {
      hovered = typeof data.id === "string" ? data.id : null;
      hoverContainer = typeof data.containerId === "string" ? data.containerId : null;
      if (hovered === null) lastReportedHover = null;
      markHover();
    }
  });
  window.addEventListener("resize", height);
  decorate();
  post({ type: "ready" });
})();`;

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * CSP for the preview document. The frame also inherits the editor page's own
 * policy, so the bridge carries that page's nonce.
 */
export function previewCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src blob: data:",
    "font-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** Turns the engine's edit-mode HTML into the preview frame's document. */
export function previewDocument(html: string, nonce: string, { disableLinks = false } = {}): string {
  const safeNonce = escapeAttribute(nonce);
  const head = `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(previewCsp(nonce))}">
<style id="pf-editor-style">${EDITOR_STYLE}</style>`;
  const bridge = `<script nonce="${safeNonce}"${disableLinks ? " data-pf-disable-links" : ""}>${BRIDGE_SOURCE}</script>`;
  let out = deferMedia(html);
  out = out.includes("<head>") ? out.replace("<head>", () => `<head>\n${head}`) : `${head}\n${out}`;
  out = out.includes("</body>") ? out.replace("</body>", () => `${bridge}\n</body>`) : `${out}\n${bridge}`;
  return out;
}
