"use client";

import type { ReactNode } from "react";
import { FormatToolbar, type FormatCommand, type SelectionState } from "@/components/editor/format-toolbar";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Mark, ProseTag } from "@/lib/page/types";
import type { NodeRect } from "@/lib/editor/insertion-slots";
import {
  PREVIEW_SANDBOX,
  deferMedia,
  injectThemeIssues,
  parseFromPreview,
  previewDocument,
  themeSignalHtml,
  type ToPreview,
} from "@/lib/editor/preview-document";

type FrameRefs = {
  frame: { current: HTMLIFrameElement | null };
  ready: { current: boolean };
};

/**
 * The nonce the browser enforces is the one in the policy of the document's
 * first load, and Next puts it on its own scripts. After a client-side
 * navigation the server renders this page with a fresh per-request nonce that
 * the browser never saw, so the prop can be stale. Read the live one back from
 * a script element (the attribute is hidden, the property is not).
 */
function enforcedNonce(fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || fallback;
}

function post(refs: FrameRefs, message: ToPreview) {
  if (!refs.ready.current) return;
  refs.frame.current?.contentWindow?.postMessage(message, "*");
}

type Props = {
  /** The theme engine's edit-mode HTML for the current draft. */
  html: string;
  /** The current token CSS. Changes are swapped in without re-rendering (#57). */
  tokensCss: string;
  nonce: string;
  selectedId: string | null;
  /** Wrapping organism id when an inner atomic component is selected. */
  ancestorId?: string | null;
  /** Explicit hover highlight sent to the iframe (keeps outlines live while hovering overlay hints). */
  hoverHighlight?: { id: string | null; containerId: string | null };
  /** Bumped when the editor wants the selected node focused in the page. */
  focusToken: number;
  onSelect: (id: string) => void;
  /** Hovered component id under a fine pointer, or null when leaving the preview. */
  onHover?: (id: string | null) => void;
  /** A link in the page was clicked (#412). The raw href; the editor decides where it goes. */
  onNavigate?: (href: string) => void;
  onText: (id: string, text: string, marks: Mark[]) => void;
  /** Boxes of the tagged elements, reported after every layout change. */
  onLayout?: (rects: NodeRect[]) => void;
  /** Pointer coordinates inside the frame, null when it leaves. */
  onPointer?: (y: number | null, x?: number | null) => void;
  /** Drawn over the frame, in its coordinates (insertion points). */
  overlay?: ReactNode;
  /**
   * Dev-mock only (#266). When this changes, the frame applies the new theme
   * immediately. Omit it and the frame stays on the draft-only path.
   */
  themeSignal?: string;
  /** Parse or manifest error. Shown inside the frame instead of a blank page. */
  themeError?: string | null;
  /** Submission-check findings. The page still renders, with this note on top. */
  themeNote?: string | null;
  /** Current heading/paragraph tag for the floating style control. */
  styleTag?: ProseTag | null;
  onStyle?: (tag: ProseTag) => void;
  /** Fired when the caret enters or leaves editable text (for quiet chrome). */
  onEditingChange?: (editing: boolean) => void;
  /** Fired when desktop inline text selection opens the floating format toolbar. */
  onFormatOpenChange?: (open: boolean) => void;
  /** When provided, images come only from this local resolver and links stay inside the editor. */
  resolveLocalImage?: (src: string) => Blob | null;
};

/**
 * Shows the draft in a sandboxed, opaque-origin iframe (see
 * lib/editor/preview-document.ts). The document is written once; later drafts
 * are posted to the bridge, which swaps the body without a reload. A
 * theme-changed signal posts `{ type: "theme" }` and applies immediately.
 */
export function PreviewFrame({
  html,
  tokensCss,
  nonce,
  selectedId,
  ancestorId = null,
  hoverHighlight,
  focusToken,
  onSelect,
  onHover,
  onNavigate,
  onText,
  onLayout,
  onPointer,
  overlay,
  themeSignal,
  themeError = null,
  themeNote = null,
  styleTag = null,
  onStyle,
  onEditingChange,
  onFormatOpenChange,
  resolveLocalImage,
}: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [initialDoc] = useState(() => {
    const liveNonce = enforcedNonce(nonce);
    const documentHtml = themeError ? themeSignalHtml("", themeError) : themeNote ? injectThemeIssues(html, themeNote) : html;
    return previewDocument(themeSignal === undefined ? html : documentHtml, liveNonce, { disableLinks: Boolean(resolveLocalImage) });
  });
  // The HTML the frame shows now. Posting the same HTML again would swap the
  // body under the author's pointer for nothing.
  const shown = useRef(deferMedia(html));
  const [height, setHeight] = useState(480);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [linkRequest, setLinkRequest] = useState(0);
  const lastEditedId = useRef<string | null>(null);
  const readyRef = useRef(false);
  const latest = useRef({
    html,
    selectedId,
    ancestorId,
    hoverHighlight,
    onSelect,
    onHover,
    onNavigate,
    onText,
    onLayout,
    onPointer,
    themeError,
    themeNote,
    themeSignal,
    onEditingChange,
    onFormatOpenChange,
    resolveLocalImage,
  });
  latest.current = {
    html,
    selectedId,
    ancestorId,
    hoverHighlight,
    onSelect,
    onHover,
    onNavigate,
    onText,
    onLayout,
    onPointer,
    themeError,
    themeNote,
    themeSignal,
    onEditingChange,
    onFormatOpenChange,
    resolveLocalImage,
  };
  const seenSignal = useRef(themeSignal);
  const pendingTheme = useRef<string | null>(null);
  const themeView = useRef({ html, themeError, themeNote });
  themeView.current = { html, themeError, themeNote };
  const media = useRef(new Map<string, Promise<Blob | null>>());
  const focusedToken = useRef(0);
  const refs = useRef<FrameRefs>({ frame: frameRef, ready: readyRef }).current;
  const showHtml = useCallback(
    (next: string) => {
      const deferred = deferMedia(next);
      if (!refs.ready.current || deferred === shown.current) return;
      shown.current = deferred;
      post(refs, { pf: 1, type: "render", html: deferred });
    },
    [refs],
  );

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      const message = parseFromPreview(event.data);
      if (!message) return;
      switch (message.type) {
        case "ready":
          readyRef.current = true;
          post(refs, { pf: 1, type: "hello" });
          if (pendingTheme.current !== null) {
            const next = pendingTheme.current;
            pendingTheme.current = null;
            shown.current = next;
            post(refs, { pf: 1, type: "theme", html: next });
          } else if (!latest.current.themeError) {
            const note = latest.current.themeSignal !== undefined ? latest.current.themeNote : null;
            showHtml(note ? injectThemeIssues(latest.current.html, note) : latest.current.html);
          }
          post(refs, { pf: 1, type: "select", id: latest.current.selectedId, ancestorId: latest.current.ancestorId });
          if (latest.current.hoverHighlight) {
            post(refs, { pf: 1, type: "hover", id: latest.current.hoverHighlight.id, containerId: latest.current.hoverHighlight.containerId });
          }
          break;
        case "select":
          latest.current.onSelect(message.id);
          break;
        case "hover":
          latest.current.onHover?.(message.id);
          break;
        case "text":
          // The bridge drops any render it deferred while the author typed and
          // waits for a fresh one, so always answer, even when nothing changed.
          shown.current = "";
          latest.current.onText(message.id, message.text, message.marks);
          setTimeout(() => {
            const current = latest.current;
            if (current.themeError) return;
            const source = current.themeSignal !== undefined && current.themeNote ? injectThemeIssues(current.html, current.themeNote) : current.html;
            showHtml(source);
          }, 0);
          break;
        case "height":
          setHeight(Math.max(320, Math.ceil(message.height)));
          break;
        case "selection": {
          if (message.id === null) {
            setSelection(null);
            latest.current.onEditingChange?.(false);
            latest.current.onFormatOpenChange?.(false);
            break;
          }
          const { pf: _pf, type: _type, ...rest } = message;
          void _pf;
          void _type;
          lastEditedId.current = message.id;
          setSelection(rest as SelectionState);
          latest.current.onEditingChange?.(true);
          latest.current.onFormatOpenChange?.(!message.collapsed || message.link !== null);
          // On a phone the keyboard hides the lower part of the page: keep the caret above it and the toolbar.
          if (window.matchMedia("(pointer: coarse)").matches && window.visualViewport && frameRef.current) {
            const caret = frameRef.current.getBoundingClientRect().top + message.bottom;
            const visibleBottom = window.visualViewport.height - 64;
            if (caret > visibleBottom) window.scrollBy({ top: caret - visibleBottom + 16 });
          }
          break;
        }
        case "navigate":
          latest.current.onNavigate?.(message.href);
          break;
        case "shortcut":
          if (message.cmd === "link") setLinkRequest((value) => value + 1);
          break;
        case "pointer":
          // Ignore iframe mouseleave: moving onto the overlay `+` or hover hint leaves the
          // frame but stays inside this wrapper (#432). Wrapper mouseleave clears.
          if (message.y === null) break;
          latest.current.onPointer?.(message.y, message.x ?? null);
          break;
        case "layout":
          latest.current.onLayout?.(message.rects);
          break;
        case "image": {
          const src = message.src;
          if (latest.current.resolveLocalImage) {
            const blob = latest.current.resolveLocalImage(src);
            if (blob) post(refs, { pf: 1, type: "image", src, blob });
            break;
          }
          let bytes = media.current.get(src);
          if (!bytes) {
            bytes = fetch(src)
              .then((response) => (response.ok ? response.blob() : null))
              .catch(() => null);
            media.current.set(src, bytes);
          }
          void bytes.then((blob) => {
            if (blob) post(refs, { pf: 1, type: "image", src, blob });
          });
          break;
        }
      }
    }
    window.addEventListener("message", onMessage);
    // The server-rendered frame may have said "ready" before this listener existed.
    frameRef.current?.contentWindow?.postMessage({ pf: 1, type: "hello" } satisfies ToPreview, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [refs, showHtml]);

  useEffect(() => {
    if (themeSignal !== undefined && themeError) return;
    showHtml(themeSignal !== undefined && themeNote ? injectThemeIssues(html, themeNote) : html);
  }, [showHtml, html, themeSignal, themeError, themeNote]);

  useEffect(() => {
    if (themeSignal === undefined || seenSignal.current === themeSignal) return;
    seenSignal.current = themeSignal;
    const view = themeView.current;
    const next = themeSignalHtml(view.html, view.themeError, view.themeNote ?? "");
    pendingTheme.current = next;
    if (!refs.ready.current) return;
    pendingTheme.current = null;
    shown.current = next;
    post(refs, { pf: 1, type: "theme", html: next });
  }, [themeSignal, refs]);

  useEffect(() => {
    post(refs, { pf: 1, type: "tokens", css: tokensCss });
  }, [refs, tokensCss]);

  useEffect(() => {
    const focus = focusToken !== focusedToken.current;
    focusedToken.current = focusToken;
    post(refs, { pf: 1, type: "select", id: selectedId, focus, ancestorId });
  }, [refs, selectedId, ancestorId, focusToken]);

  const hoverId = hoverHighlight?.id ?? null;
  const hoverContainerId = hoverHighlight?.containerId ?? null;
  useEffect(() => {
    post(refs, { pf: 1, type: "hover", id: hoverId, containerId: hoverContainerId });
  }, [refs, hoverId, hoverContainerId]);

  function format(command: FormatCommand) {
    // The link field takes focus from the page, which then reports no selection; fall back to the last one.
    const id = selection?.id ?? lastEditedId.current;
    if (!id) return;
    post(refs, command.cmd === "link" ? { pf: 1, type: "format", id, cmd: "link", href: command.href } : { pf: 1, type: "format", id, cmd: command.cmd });
  }

  return (
    <div
      className="relative"
      onMouseMove={(event) => {
        // Overlay controls sit above the iframe, so the frame never sees this pointer.
        if (event.target === frameRef.current) return;
        const frame = frameRef.current;
        if (!frame) return;
        const box = frame.getBoundingClientRect();
        latest.current.onPointer?.(event.clientY - box.top, event.clientX - box.left);
      }}
      onMouseLeave={() => {
        latest.current.onPointer?.(null, null);
        latest.current.onHover?.(null);
      }}
    >
      <iframe
        ref={frameRef}
        title="Page preview"
        sandbox={PREVIEW_SANDBOX}
        srcDoc={initialDoc}
        className="block w-full bg-white"
        style={{ height }}
      />
      {overlay}
      <FormatToolbar selection={selection} onFormat={format} styleTag={styleTag} onStyle={onStyle} linkRequest={linkRequest} />
    </div>
  );
}
