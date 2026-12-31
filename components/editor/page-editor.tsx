"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppHeaderView, type AppNavigation } from "@/components/app-header-view";
import { DomainsPanel } from "@/components/editor/domains-panel";
import { BlockActions } from "@/components/editor/block-actions";
import { ColumnDividers, ColumnLayoutPanel, ColumnSheet } from "@/components/editor/column-layout";
import { ComponentHints } from "@/components/editor/component-hints";
import { EditorChip } from "@/components/editor/editor-chip";
import { EditorMenu } from "@/components/editor/editor-menu";
import { ReorderSheet } from "@/components/editor/reorder-sheet";
import { highlightIdsFor, resolveComponentHierarchy } from "@/lib/editor/component-select";
import { resolveLinkTarget } from "@/lib/editor/link-target";
import { duplicateNode, nodeLabel, nodeSnippet } from "@/lib/editor/reorder";
import { resolveDropTarget, siblingMoveIndex, type DropTarget } from "@/lib/editor/drop-target";
import { locateNode } from "@/lib/page/cell";
import { InsertionLayer, type InsertKind } from "@/components/editor/insertion-layer";
import { ImageControls, pickImageFile, uploadWorkspaceImage } from "@/components/editor/image-controls";
import { DataTablePanel } from "@/components/editor/data-table-panel";
import { PreviewFrame } from "@/components/editor/preview-frame";
import { DEVICE_WIDTH, SiteBar, type Device, type EditorMode } from "@/components/editor/site-bar";
import { PagesTree } from "@/components/site/pages-tree";
import { useCoarsePointer, useCompactChrome } from "@/components/editor/use-viewport";
import { useDevThemeLive } from "@/components/dev-theme-live";
import { sameMarks } from "@/lib/page/marks";
import type { CropRect } from "@/lib/editor/crop";
import { INSERT_HIT_COARSE, INSERT_HIT_FINE, pickNearSlot } from "@/lib/editor/insertion-hit";
import { cellInsertionSlots, insertionSlots, type InsertionSlot, type NodeRect } from "@/lib/editor/insertion-slots";
import { firstHeadingText, normalizeSlug, slugSegment } from "@/lib/content/slug";
import { applyOps } from "@/lib/page/ops";
import { coalescePending } from "@/lib/editor/pending";
import { rebaseOps } from "@/lib/editor/rebase";
import { STUDIO_IMAGE_ID, STUDIO_IMAGE_SVG } from "@/lib/page/fixture-media";
import { ImportReview } from "./import-review";
import {
  createId,
  type Block,
  type Cell,
  type Mark,
  type Op,
  type DataTableView,
  type Page,
  type Prose,
  type ProseTag,
  type Section,
} from "@/lib/page/types";
import { pageTitle } from "@/lib/page/types";
import { renderPage } from "@/lib/theme/engine";
import { withPresentation } from "@/lib/theme/presentation";
import { resolveTokens, tokenDefs, tokensCss as compileTokens, type TokenValues } from "@/lib/theme/tokens";
import type { DevThemeSeed } from "@/lib/dev/theme-types";
import type { AvailableTheme, PagePresentation, SiteThemeConfig } from "@/lib/site/theme-config";
import { siteFetch } from "@/lib/site/client";
import { editorHref } from "@/lib/site/ids";
import type { ThemePackage } from "@/lib/theme/package";

const buttonClass =
  "border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50";

const styleTags: ProseTag[] = ["p", "h1", "h2", "h3", "h4"];

type EditorState = {
  draft: Page;
  basePage: Page;
  savedRevision: string;
  pending: Op[];
  /** Earlier states of the draft, newest last, for undo. One entry per edit; consecutive typing in one node is one. */
  history: Snapshot[];
  future: Snapshot[];
};

type Snapshot = { draft: Page; pending: Op[] };

const HISTORY_LIMIT = 100;
const SANDBOX_MEDIA_LIMIT = 25 * 1024 * 1024;
const INITIAL_PRESENTATION: PagePresentation = { template: "page", sectionStyles: {} };

type Published = {
  previewPath: string;
  url?: string;
};

function createModel(page: Page): EditorState {
  const draft = structuredClone(page);
  return {
    draft,
    basePage: structuredClone(draft),
    savedRevision: draft.revisionId,
    pending: [],
    history: [],
    future: [],
  };
}

function applyEdit(state: EditorState, op: Op, merge = false, fallbackPath?: string): EditorState {
  const draft = applyOps(structuredClone(state.draft), [op], fallbackPath !== undefined ? { fallbackPath } : undefined);
  if (!draft?.sections) throw new Error("Edit failed");
  const { pending, merged } = coalescePending(state.pending, op, merge);
  const history = merged ? state.history : [...state.history, { draft: state.draft, pending: state.pending }].slice(-HISTORY_LIMIT);
  return { ...state, draft, pending, history, future: merged ? state.future : [] };
}

function undoState(state: EditorState): EditorState {
  const snap = state.history[state.history.length - 1];
  if (!snap) return state;
  return {
    ...state,
    draft: snap.draft,
    pending: snap.pending,
    history: state.history.slice(0, -1),
    future: [{ draft: state.draft, pending: state.pending }, ...state.future],
  };
}

function redoState(state: EditorState): EditorState {
  const snap = state.future[0];
  if (!snap) return state;
  return {
    ...state,
    draft: snap.draft,
    pending: snap.pending,
    history: [...state.history, { draft: state.draft, pending: state.pending }],
    future: state.future.slice(1),
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "Edit failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asPage(value: unknown): Page | null {
  if (!isRecord(value)) return null;
  if (typeof value.fileId !== "string" || typeof value.revisionId !== "string") return null;
  if (typeof value.path !== "string" || !Array.isArray(value.sections)) return null;
  if (!isRecord(value.metadata)) return null;
  return value as Page;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorText(data: unknown, response: Response): string {
  if (isRecord(data) && typeof data.error === "string" && data.error) return data.error;
  if (response.statusText) return response.statusText;
  return "Request failed";
}

function listText(node: Prose): string {
  if (Array.isArray(node.items)) return node.items.join("\n");
  return node.text ?? "";
}

function styleChoices(tag: ProseTag): ProseTag[] {
  if (styleTags.includes(tag)) return styleTags;
  return [tag, ...styleTags];
}

function paragraphNode(): Prose {
  return { kind: "prose", id: createId("p"), tag: "p", text: "" };
}

function proseNode(text: string): Prose {
  return { kind: "prose", id: createId("p"), tag: "p", text };
}

function cellWith(text: string): Cell {
  return { id: createId("cell"), children: [proseNode(text)] };
}

function heroBlock(): Block {
  return {
    kind: "block",
    id: createId("block"),
    name: "hero",
    options: [],
    rows: [[cellWith("New hero")]],
  };
}

function columnsBlock(): Block {
  return {
    kind: "block",
    id: createId("block"),
    name: "columns",
    options: ["contained"],
    rows: [[cellWith("Left"), cellWith("Right")]],
  };
}

function cardsBlock(): Block {
  return {
    kind: "block",
    id: createId("block"),
    name: "cards",
    options: [],
    rows: [[cellWith("Card"), cellWith("Card")]],
  };
}

function dataTableBlock(id = createId("block")): Block {
  return { kind: "block", id, name: "data-table", options: [], rows: [] };
}

function findSection(page: Page, sectionId: string): Section | undefined {
  return page.sections.find((section) => section.id === sectionId);
}

/** Where a data-pf-id from the preview sits in the draft. */
type Located = { section: Section; block?: Block; prose?: Prose };

function locate(page: Page, id: string | null): Located | null {
  if (!id) return null;
  for (const section of page.sections) {
    if (section.id === id) return { section };
    for (const child of section.children) {
      if (child.id === id) return child.kind === "block" ? { section, block: child } : { section, prose: child };
      if (child.kind !== "block") continue;
      for (const row of child.rows) {
        for (const cell of row) {
          const prose = cell.children.find((node) => node.id === id);
          if (prose) return { section, block: child, prose };
        }
      }
    }
  }
  return null;
}

export function PageEditor({
  initial,
  sample,
  sitePages,
  siteId,
  siteName,
  theme,
  nonce,
  siteConfig,
  presentation: initialPresentation,
  themes = [],
  drift = null,
  dataTablesAllowed = true,
  changedInSheet = false,
  devMock = false,
  devSnapshot = null,
  navigation,
  initialSettingsOpen = false,
  mode = "workspace",
  sandboxThemes = [],
  sandboxSignedIn = false,
}: {
  initial: Page;
  sample: boolean;
  /** Other pages in this site, shown in the header switcher when `?site=1`. */
  sitePages?: { fileId: string; title: string; path: string }[];
  /** Site whose pages the switcher lists (#439). */
  siteId?: string;
  /** Active site name shown in the editor bar so publish cannot be ambiguous (#440). */
  siteName?: string;
  theme: ThemePackage;
  nonce: string;
  /** Null when there is no stored site (sample mode or no database). */
  siteConfig: Pick<SiteThemeConfig, "settings" | "tokens"> | null;
  presentation: PagePresentation | null;
  /** Themes the site can switch to (#64); empty without a stored site. */
  themes?: AvailableTheme[];
  /** Set when the Doc changed outside Pagefirst since the last save or publish (#31). */
  drift?: { modifiedBy?: string | null; modifiedTime?: string | null } | null;
  dataTablesAllowed?: boolean;
  changedInSheet?: boolean;
  /** Live disk themes (#266). Ignored unless dev-mock is on. */
  devMock?: boolean;
  devSnapshot?: DevThemeSeed | null;
  /** Authenticated app chrome, resolved on the server with the current request. */
  navigation: AppNavigation;
  initialSettingsOpen?: boolean;
  mode?: "workspace" | "sandbox";
  sandboxThemes?: ThemePackage[];
  sandboxSignedIn?: boolean;
}) {
  const sandbox = mode === "sandbox";
  const [reviewing, setReviewing] = useState(false);
  const [showDrift, setShowDrift] = useState(Boolean(drift));
  const [model, setModel] = useState(() => createModel(initial));
  const modelRef = useRef(model);
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [conflict, setConflict] = useState(false);
  // Docked Pages tree (#411): open by default on wide screens, remembered per browser.
  const [pagesOpen, setPagesOpen] = useState(false);
  const [viewMode, setViewMode] = useState<EditorMode>("edit");
  const [device, setDevice] = useState<Device>("desktop");
  const previewing = !sandbox && viewMode === "preview";
  useEffect(() => {
    const saved = window.localStorage.getItem("pagefirst.pages-panel");
    setPagesOpen(saved ? saved === "open" : window.matchMedia("(min-width: 1024px)").matches);
  }, []);
  function togglePages() {
    setPagesOpen((open) => {
      window.localStorage.setItem("pagefirst.pages-panel", open ? "closed" : "open");
      return !open;
    });
  }
  const [committing, setCommitting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const committingRef = useRef(false);
  const publishingRef = useRef(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [usage, setUsage] = useState<PublishUsage | null>(null);
  const [publicCopy, setPublicCopy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [previewHoverId, setPreviewHoverId] = useState<string | null>(null);
  const [formatBarOpen, setFormatBarOpen] = useState(false);
  const [tableError, setTableError] = useState<{ slot: InsertionSlot; message: string } | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [rects, setRects] = useState<NodeRect[]>([]);
  const [dragging, setDragging] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [columnSheet, setColumnSheet] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [editingText, setEditingText] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [sandboxTheme, setSandboxTheme] = useState(theme);
  const [previewVersion, setPreviewVersion] = useState(0);
  const sandboxImages = useRef(new Map<string, Blob>());
  const sandboxCropOrigins = useRef(new Map<string, { originalId: string; crop: CropRect }>());
  const [cropDialogOpen, setCropDialogOpen] = useState(false);
  const cropOpenRef = useRef(false);
  cropOpenRef.current = cropDialogOpen;
  const [presentation, setPresentation] = useState<PagePresentation>(
    () => initialPresentation ?? INITIAL_PRESENTATION,
  );

  const [brand, setBrand] = useState(() => ({
    tokens: { ...(siteConfig?.tokens ?? {}) } as TokenValues,
    settings: { ...(siteConfig?.settings ?? {}) },
  }));
  // Token changes swap CSS in the preview and never re-render templates (#57);
  // a render for another reason picks up the latest values from here.
  const tokensRef = useRef(brand.tokens);
  tokensRef.current = brand.tokens;
  const brandSave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasSite = sandbox || siteConfig !== null;

  const [knownSitePages, setKnownSitePages] = useState(sitePages);
  useEffect(() => {
    setKnownSitePages(sitePages);
  }, [sitePages]);

  modelRef.current = model;
  const dirty = model.pending.length > 0;
  const { draft } = model;
  const initialHasTitleSlug = Boolean(
    (initial.metadata.title && slugSegment(initial.metadata.title)) ||
      (() => {
        const heading = firstHeadingText(initial.sections);
        return heading ? slugSegment(heading) : "";
      })(),
  );
  const docFallbackPath = useMemo(() => {
    if (!initial.metadata.slug && !initialHasTitleSlug) return initial.path;
    const listedTitle = knownSitePages?.find((entry) => entry.fileId === initial.fileId)?.title;
    const fromListed = listedTitle ? slugSegment(listedTitle) : "";
    return fromListed || undefined;
  }, [initial.metadata.slug, initial.path, initial.fileId, initialHasTitleSlug, knownSitePages]);
  const docFallbackRef = useRef<string | undefined>(docFallbackPath);
  docFallbackRef.current = docFallbackPath;
  const draftHeading = firstHeadingText(draft.sections);
  const hasTitleSlug = Boolean(
    (draft.metadata.title && slugSegment(draft.metadata.title)) ||
      (draftHeading && slugSegment(draftHeading)),
  );
  const slugConflict = useMemo(() => {
    const other = knownSitePages?.find((entry) => entry.fileId !== draft.fileId && entry.path === draft.path);
    if (!other) return null;
    const displayPath = draft.path === "index" ? "/" : `/${draft.path}`;
    return `Another page ("${other.title}") already uses ${displayPath}.`;
  }, [knownSitePages, draft.fileId, draft.path]);
  const liveTheme = useDevThemeLive(!sandbox && devMock, devSnapshot, theme);
  const previewTheme = sandbox ? sandboxTheme : liveTheme?.theme ?? theme;
  const fatalError = devMock && liveTheme && !liveTheme.theme ? liveTheme.error ?? "Theme failed to load" : null;
  const themeNote = devMock && liveTheme?.theme && liveTheme.error ? liveTheme.error : null;
  const devTemplate = devMock && liveTheme && Object.hasOwn(previewTheme.manifest.templates, liveTheme.template) ? liveTheme.template : null;
  const rendered = useMemo(() => {
    if (fatalError) return { html: "", csp: "", warnings: [] as string[], error: fatalError };
    try {
      const site = hasSite ? { settings: brand.settings, tokens: tokensRef.current } : null;
      const applied = withPresentation(draft, site, site ? presentation : null);
      const options = { ...applied.options, mode: "edit" as const };
      if (devTemplate) options.template = devTemplate;
      return { ...renderPage(applied.page, previewTheme, options), error: "" };
    } catch (error) {
      return { html: "", csp: "", warnings: [], error: messageOf(error) };
    }
  }, [draft, previewTheme, hasSite, presentation, brand.settings, fatalError, devTemplate]);
  const tokenStyle = useMemo(() => compileTokens(resolveTokens(previewTheme, brand.tokens)), [previewTheme, brand.tokens]);
  const inlineError = fatalError || (devMock ? rendered.error || null : null);
  const themeSignal = sandbox ? sandboxTheme.manifest.name : devMock && liveTheme ? `${liveTheme.revision}:${inlineError ?? ""}:${themeNote ?? ""}` : undefined;
  const located = locate(draft, selectedId);
  const sectionSlots = useMemo(() => insertionSlots(draft.sections, rects), [draft.sections, rects]);
  const topNode = located ? (located.block ?? located.prose ?? null) : null;
  const innerProse = located?.block && located.prose ? located.prose : null;
  const selectedColumns = !innerProse && topNode?.kind === "block" && topNode.name === "columns" ? topNode : null;
  const columnsId = selectedColumns?.id ?? null;
  const cellSlots = cellInsertionSlots(draft.sections, rects, columnsId);
  const slots = [...sectionSlots, ...cellSlots];
  const topRect = topNode ? rects.find((rect) => rect.id === topNode.id) : undefined;
  const topSection = located?.section;
  const topIndex = topNode && topSection ? topSection.children.findIndex((child) => child.id === topNode.id) : -1;
  const actionNode = innerProse ?? topNode;
  const actionRect = actionNode ? rects.find((rect) => rect.id === actionNode.id) : undefined;
  const innerPlace = innerProse ? locateNode(draft, innerProse.id) : null;
  const selectedHierarchy = useMemo(() => resolveComponentHierarchy(draft, selectedId), [draft, selectedId]);
  const hoveredHierarchy = useMemo(() => resolveComponentHierarchy(draft, hoveredId), [draft, hoveredId]);
  const hoveredRect = hoveredHierarchy ? rects.find((rect) => rect.id === hoveredHierarchy.target.id) ?? null : null;
  const hoverHighlight = useMemo(() => {
    if (dragging || previewing) return { id: null, containerId: null };
    if (previewHoverId) {
      if (selectedHierarchy?.organism?.id === previewHoverId) {
        return { id: previewHoverId, containerId: null };
      }
      const next = highlightIdsFor(hoveredHierarchy, previewHoverId);
      return { id: next.primaryId, containerId: next.containerId };
    }
    if (!hoveredHierarchy || hoveredHierarchy.target.id === selectedId) {
      return { id: null, containerId: null };
    }
    const next = highlightIdsFor(hoveredHierarchy, null);
    return { id: next.primaryId, containerId: next.containerId };
  }, [dragging, previewing, previewHoverId, selectedHierarchy, hoveredHierarchy, selectedId]);
  const styleTag =
    located?.prose && styleTags.includes(located.prose.tag) ? located.prose.tag : null;
  const needsDeepSettings = Boolean(located?.prose && (located.prose.tag === "ul" || located.prose.tag === "ol"));
  const imageNode = located?.prose?.tag === "img" ? located.prose : null;
  const imageRect = imageNode ? rects.find((rect) => rect.id === imageNode.id) : undefined;
  const compactChrome = useCompactChrome();
  const coarsePointer = useCoarsePointer();
  const coarsePointerRef = useRef(coarsePointer);
  coarsePointerRef.current = coarsePointer;

  useEffect(() => {
    if (needsDeepSettings) setSettingsOpen(true);
  }, [needsDeepSettings, selectedId]);
  // Where the Editor chip's Insert block goes: after the selected block, else the end of the page.
  const chipSlot =
    (topNode && topSection ? sectionSlots.find((slot) => slot.sectionId === topSection.id && slot.index === topIndex + 1) : undefined) ?? sectionSlots[sectionSlots.length - 1] ?? null;
  const history = useRef({ undo: () => {}, redo: () => {} });
  history.current = { undo, redo };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (cropOpenRef.current) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      if (event.shiftKey) history.current.redo();
      else history.current.undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [nearKey, setNearKey] = useState<string | null>(null);
  function onPreviewPointer(y: number | null, x: number | null = null) {
    const hit = coarsePointerRef.current ? INSERT_HIT_COARSE : INSERT_HIT_FINE;
    setNearKey((current) => pickNearSlot(slotsRef.current, y, current, hit, undefined, x));
  }
  function onPreviewHover(id: string | null) {
    setHoveredId(id);
    if (id === null) setPreviewHoverId(null);
  }
  function selectComponent(id: string | null) {
    setSelectedId(id);
    setHoveredId(null);
    setPreviewHoverId(null);
  }

  function edit(op: Op, merge = false): boolean {
    const current = modelRef.current;
    try {
      const next = applyEdit(current, op, merge, docFallbackRef.current);
      modelRef.current = next;
      setModel(next);
      setStatus("");
      return true;
    } catch (error) {
      setStatus(messageOf(error));
      return false;
    }
  }

  /** Inserts at a boundary and moves the caret to the first thing the author can type in. */
  function insertProseAt(slot: InsertionSlot, node: Prose): boolean {
    if (slot.cell) {
      return edit({
        op: "insertCellProse",
        blockId: slot.cell.blockId,
        row: slot.cell.row,
        col: slot.cell.col,
        index: slot.index,
        node,
      });
    }
    return edit({ op: "insertProse", sectionId: slot.sectionId, index: slot.index, node });
  }

  function insertAt(slot: InsertionSlot, kind: InsertKind) {
    if (!findSection(modelRef.current.draft, slot.sectionId)) return;
    if (slot.cell && (kind === "hero" || kind === "columns" || kind === "cards" || kind === "data-table")) return;
    if (kind === "image") {
      const place = (driveFileId: string, alt: string) => {
        if (!findSection(modelRef.current.draft, slot.sectionId)) return;
        const node: Prose = { kind: "prose", id: createId("p"), tag: "img", image: { driveFileId, alt } };
        if (insertProseAt(slot, node)) setSelectedId(node.id);
      };
      if (sandbox) {
        place(STUDIO_IMAGE_ID, "Studio");
        return;
      }
      // Workspace: choose a file, upload it, then insert the block (#353).
      pickImageFile((file) => {
        setStatus("Uploading image…");
        void uploadWorkspaceImage(file).then(
          (id) => {
            setStatus("");
            place(id, "");
          },
          (error: unknown) => setStatus(messageOf(error)),
        );
      });
      return;
    }
    if (kind === "text" || kind === "heading" || kind === "list") {
      const node: Prose =
        kind === "heading"
          ? { kind: "prose", id: createId("p"), tag: "h2", text: "" }
          : kind === "list"
            ? { kind: "prose", id: createId("p"), tag: "ul", items: [""] }
            : paragraphNode();
      if (insertProseAt(slot, node)) {
        setSelectedId(node.id);
        setFocusToken((token) => token + 1);
      }
      return;
    }
    if (kind === "data-table") {
      void insertDataTable(slot);
      return;
    }
    const block = kind === "hero" ? heroBlock() : kind === "columns" ? columnsBlock() : cardsBlock();
    if (edit({ op: "insertBlock", sectionId: slot.sectionId, index: slot.index, block })) {
      setSelectedId(block.rows[0]?.[0]?.children[0]?.id ?? block.id);
      setFocusToken((token) => token + 1);
    }
  }

  async function insertDataTable(slot: InsertionSlot) {
    if (!dataTablesAllowed) {
      setStatus("Data tables need a paid plan. Upgrade to create a Sheet.");
      return;
    }
    const block = dataTableBlock();
    setTableError(null);
    setStatus("Creating data table…");
    try {
      const response = await siteFetch(siteId, `/api/pages/${modelRef.current.draft.fileId}/data-tables`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: block.id, caption: "Data table", pageTitle: pageTitle(modelRef.current.draft) }),
      });
      const data = await readJson(response);
      if (!response.ok) {
        const message = errorText(data, response);
        setTableError({ slot, message });
        setStatus(message);
        return;
      }
      const table = isRecord(data) && isRecord(data.table) ? (data.table as DataTableView) : undefined;
      const withGrid = table ? { ...block, dataTable: table } : block;
      if (edit({ op: "insertBlock", sectionId: slot.sectionId, index: slot.index, block: withGrid })) {
        setSelectedId(block.id);
        setStatus("");
      }
    } catch (error) {
      const message = messageOf(error);
      setTableError({ slot, message });
      setStatus(message);
    }
  }

  function setColumnOptions(blockId: string, options: string[], merge: boolean) {
    edit({ op: "setBlockOptions", nodeId: blockId, options }, merge);
  }

  function undo() {
    const next = undoState(modelRef.current);
    if (next === modelRef.current) return;
    modelRef.current = next;
    setModel(next);
    setStatus("");
    if (selectedId && !locate(next.draft, selectedId)) setSelectedId(null);
  }

  function redo() {
    const next = redoState(modelRef.current);
    if (next === modelRef.current) return;
    modelRef.current = next;
    setModel(next);
    setStatus("");
    if (selectedId && !locate(next.draft, selectedId)) setSelectedId(null);
  }

  /** Moves a top-level node and says where it went, for screen readers. */
  function moveNodeTo(nodeId: string, toSectionId: string, index: number): boolean {
    if (!edit({ op: "moveNode", nodeId, toSectionId, index })) return false;
    const section = findSection(modelRef.current.draft, toSectionId);
    const node = section?.children.find((child) => child.id === nodeId);
    if (section && node) setAnnouncement(`Moved ${nodeLabel(node)} to position ${section.children.indexOf(node) + 1} of ${section.children.length}.`);
    return true;
  }

  function applyDrop(nodeId: string, target: DropTarget) {
    if (target.kind === "blocked") return;
    if (target.kind === "cell") {
      const place = locateNode(modelRef.current.draft, nodeId);
      if (place.kind === "cell" && place.block.id === target.blockId && place.row === target.row && place.col === target.col && place.index === target.index) {
        return;
      }
      if (!edit({ op: "moveNode", nodeId, toBlockId: target.blockId, row: target.row, col: target.col, index: target.index })) return;
      setSelectedId(nodeId);
      setAnnouncement(`Moved ${nodeLabel(locate(modelRef.current.draft, nodeId)?.prose ?? { kind: "prose", id: nodeId, tag: "p" })}. ${target.label}.`);
      return;
    }
    const to = siblingMoveIndex(modelRef.current.draft, nodeId, target.slot);
    if (to) moveNodeTo(nodeId, to.toSectionId, to.index);
  }

  function moveBlock(sectionId: string, nodeId: string, direction: -1 | 1) {
    const section = findSection(modelRef.current.draft, sectionId);
    if (!section) return;
    const from = section.children.findIndex((node) => node.id === nodeId);
    const index = from + direction;
    if (from < 0 || index < 0 || index >= section.children.length) return;
    moveNodeTo(nodeId, sectionId, index);
  }

  function moveInner(nodeId: string, direction: -1 | 1) {
    const place = locateNode(modelRef.current.draft, nodeId);
    if (place.kind !== "cell") return;
    const index = place.index + direction;
    if (index < 0 || index >= place.block.rows[place.row]![place.col]!.children.length) return;
    if (!edit({ op: "moveNode", nodeId, toBlockId: place.block.id, row: place.row, col: place.col, index })) return;
    setAnnouncement(`Moved ${nodeLabel(place.node)} to position ${index + 1} of the cell.`);
  }

  function duplicateTopNode(sectionId: string, nodeId: string) {
    const section = findSection(modelRef.current.draft, sectionId);
    const at = section?.children.findIndex((child) => child.id === nodeId) ?? -1;
    const source = section?.children[at];
    if (!section || !source) return;
    if (source.kind === "block" && source.name === "data-table") {
      void duplicateDataTable(sectionId, source, at);
      return;
    }
    const copy = duplicateNode(source);
    const ok = copy.kind === "block"
      ? edit({ op: "insertBlock", sectionId, index: at + 1, block: copy })
      : edit({ op: "insertProse", sectionId, index: at + 1, node: copy });
    if (ok) {
      setSelectedId(copy.id);
      setAnnouncement(`Duplicated ${nodeLabel(source)}.`);
    }
  }

  async function duplicateDataTable(sectionId: string, source: Block, at: number) {
    const copy = duplicateNode(source) as Block;
    try {
      const response = await siteFetch(siteId, `/api/pages/${modelRef.current.draft.fileId}/data-tables/${source.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "duplicate", newNodeId: copy.id }),
      });
      const data = await readJson(response);
      if (!response.ok) {
        setStatus(errorText(data, response));
        return;
      }
      const table = isRecord(data) && isRecord(data.table) ? (data.table as DataTableView) : undefined;
      if (edit({ op: "insertBlock", sectionId, index: at + 1, block: table ? { ...copy, dataTable: table } : copy })) {
        setSelectedId(copy.id);
        setAnnouncement("Duplicated Data table.");
      }
    } catch (error) {
      setStatus(messageOf(error));
    }
  }

  function duplicateInner(nodeId: string) {
    const place = locateNode(modelRef.current.draft, nodeId);
    if (place.kind !== "cell") return;
    const copy = duplicateNode(place.node) as Prose;
    if (
      edit({
        op: "insertCellProse",
        blockId: place.block.id,
        row: place.row,
        col: place.col,
        index: place.index + 1,
        node: copy,
      })
    ) {
      setSelectedId(copy.id);
      setAnnouncement(`Duplicated ${nodeLabel(place.node)}.`);
    }
  }

  function deleteTopNode(nodeId: string) {
    const node = locate(modelRef.current.draft, nodeId);
    const deletingInner = Boolean(node?.block && node.prose);
    const label = node?.prose ? nodeLabel(node.prose) : node?.block ? nodeLabel(node.block) : "block";
    if (!deletingInner && node?.block?.name === "data-table") {
      const trashSheet = window.confirm("Unlink this data table? OK keeps the Google Sheet. Cancel leaves the table. Use the next prompt to trash the Sheet.");
      if (!trashSheet && !window.confirm("Remove the table from the page and keep the Sheet?")) return;
      const alsoTrash = window.confirm("Also trash the Google Sheet?");
      void siteFetch(siteId, `/api/pages/${modelRef.current.draft.fileId}/data-tables/${nodeId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trashSheet: alsoTrash }),
      });
    }
    if (edit({ op: "removeNode", nodeId })) {
      setSelectedId(deletingInner && node?.block ? node.block.id : null);
      setAnnouncement(`Deleted ${label}.`);
    }
  }

  function onPreviewText(id: string, text: string, marks: Mark[]) {
    const node = locate(modelRef.current.draft, id)?.prose;
    if (!node || node.tag === "img" || node.tag === "ul" || node.tag === "ol") return;
    if ((node.text ?? "") === text && sameMarks(text, node.marks, marks)) return;
    edit({ op: "replaceText", nodeId: id, text, marks });
  }

  function changeBrand(next: { tokens: TokenValues; settings: Record<string, string | number | boolean> }) {
    setBrand(next);
    if (sandbox) return;
    if (brandSave.current) clearTimeout(brandSave.current);
    brandSave.current = setTimeout(() => {
      void (async () => {
        try {
          const response = await siteFetch(siteId, "/api/site/theme", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(next),
          });
          const data = await readJson(response);
          setStatus(response.ok ? "Brand saved." : errorText(data, response));
        } catch (error) {
          setStatus(messageOf(error));
        }
      })();
    }, 600);
  }

  async function savePresentation(next: PagePresentation) {
    const previous = presentation;
    setPresentation(next);
    if (sandbox) return;
    try {
      const response = await siteFetch(siteId, `/api/pages/${modelRef.current.draft.fileId}/presentation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await readJson(response);
      if (!response.ok) {
        setPresentation(previous);
        setStatus(errorText(data, response));
        return;
      }
      setStatus("Saved.");
    } catch (error) {
      setPresentation(previous);
      setStatus(messageOf(error));
    }
  }

  async function onCommit() {
    if (sandbox) {
      showWorkspaceMessage();
      return;
    }
    const current = modelRef.current;
    if (current.pending.length === 0 || committingRef.current) return;
    committingRef.current = true;
    setCommitting(true);
    try {
      const response = await siteFetch(siteId, `/api/pages/${current.draft.fileId}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseRevisionId: current.savedRevision,
          ops: current.pending,
        }),
      });
      const data = await readJson(response);
      const page = isRecord(data) ? asPage(data.page) : null;
      if (response.status === 200 && isRecord(data) && data.ok === true && page) {
        const next = createModel(page);
        modelRef.current = next;
        setModel(next);
        setConflict(false);
        setStatus("Committed.");
        window.dispatchEvent(new Event("pagefirst:pages-changed"));
        return;
      }
      if (isRecord(data) && data.ok === false && (data.status === 409 || response.status === 409)) {
        setConflict(true);
        setStatus(errorText(data, response));
        return;
      }
      setConflict(false);
      setStatus(errorText(data, response));
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  }

  function onApplyImport(docPage: Page, keepDoc: ReadonlySet<string>) {
    const current = modelRef.current;
    const { page, kept, dropped } = rebaseOps(docPage, current.pending, keepDoc);
    const next: EditorState = {
      draft: page,
      basePage: structuredClone(docPage),
      savedRevision: docPage.revisionId,
      pending: kept,
      history: [],
      future: [],
    };
    modelRef.current = next;
    setModel(next);
    setConflict(false);
    setReviewing(false);
    setShowDrift(false);
    setStatus(
      dropped.length > 0
        ? `Imported the Doc's changes. ${dropped.length} of your edits were left out.`
        : kept.length > 0
          ? "Imported the Doc's changes. Your uncommitted edits are kept."
          : "Imported the Doc's changes.",
    );
  }

  async function onReload() {
    if (sandbox) return;
    const fileId = modelRef.current.draft.fileId;
    try {
      const response = await siteFetch(siteId, `/api/pages/${fileId}`, { cache: "no-store" });
      const data = await readJson(response);
      const page = isRecord(data) ? asPage(data.page) : null;
      if (page) {
        const next = createModel(page);
        modelRef.current = next;
        setModel(next);
        setConflict(false);
        setStatus("");
        return;
      }
      setStatus(errorText(data, response));
    } catch (error) {
      setStatus(messageOf(error));
    }
  }

  async function loadUsage() {
    try {
      const response = await siteFetch(siteId, "/api/site/usage");
      const data = await readJson(response);
      if (response.ok && isRecord(data) && isRecord(data.limits)) setUsage(data as unknown as PublishUsage);
    } catch {
      // The meter is a convenience; publishing works without it.
    }
  }

  useEffect(() => {
    if (!sandbox) void loadUsage();
  }, [sandbox]);

  async function onPublish() {
    if (sandbox) {
      showWorkspaceMessage();
      return;
    }
    const current = modelRef.current;
    if (publishingRef.current) return;
    if (current.pending.length > 0) {
      setStatus("Commit your edits before publishing.");
      return;
    }
    publishingRef.current = true;
    setPublishing(true);
    try {
      const response = await siteFetch(siteId, `/api/pages/${current.draft.fileId}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ public: publicCopy }),
      });
      const data = await readJson(response);
      if (
        response.ok &&
        isRecord(data) &&
        data.ok === true &&
        typeof data.previewPath === "string"
      ) {
        setPublished({
          previewPath: data.previewPath,
          url: typeof data.url === "string" ? data.url : undefined,
        });
        setStatus(typeof data.warning === "string" ? data.warning : "");
        window.dispatchEvent(new Event("pagefirst:pages-changed"));
        return;
      }
      setStatus(errorText(data, response));
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      publishingRef.current = false;
      setPublishing(false);
      void loadUsage();
    }
  }

  const cloudflare =
    published?.url && published.url.startsWith("https://") ? published.url : null;

  function showWorkspaceMessage() {
    setStatus(sandboxSignedIn ? "Open your workspace to save and publish a page." : "Sign in to save and publish a page in your workspace.");
  }

  function changeSandboxTheme(name: string) {
    const next = sandboxThemes.find((option) => option.manifest.name === name);
    if (!next) return;
    setSandboxTheme(next);
    if (!Object.hasOwn(next.manifest.templates, presentation.template)) {
      setPresentation({ ...presentation, template: "page" });
    }
  }

  function storeSandboxImage(file: Blob): string {
    let used = 0;
    for (const image of sandboxImages.current.values()) used += image.size;
    if (used + file.size > SANDBOX_MEDIA_LIMIT) throw new Error("Sandbox image limit reached. Reset the sandbox to try more images.");
    const id = createId("sandbox");
    sandboxImages.current.set(id, file);
    return id;
  }

  function resolveSandboxImage(src: string): Blob | null {
    const id = src.slice("/api/media/".length);
    if (id === STUDIO_IMAGE_ID) return new Blob([STUDIO_IMAGE_SVG], { type: "image/svg+xml" });
    return sandboxImages.current.get(id) ?? null;
  }

  function cropInfoFor(driveFileId: string): { originalId: string; crop: CropRect | null; isCropped: boolean } {
    const origin = sandboxCropOrigins.current.get(driveFileId);
    if (origin) return { originalId: origin.originalId, crop: origin.crop, isCropped: true };
    return { originalId: driveFileId, crop: null, isCropped: false };
  }

  function resetSandbox() {
    const next = createModel(initial);
    modelRef.current = next;
    setModel(next);
    setSelectedId(null);
    setHoveredId(null);
    setPreviewHoverId(null);
    setRects([]);
    setEditingText(false);
    setNearKey(null);
    setSandboxTheme(theme);
    setPresentation(INITIAL_PRESENTATION);
    setBrand({ tokens: {}, settings: {} });
    sandboxImages.current.clear();
    sandboxCropOrigins.current.clear();
    setCropDialogOpen(false);
    setPreviewVersion((version) => version + 1);
    setStatus("Sandbox reset.");
  }

  /** A link clicked in the canvas (#412): open the page in the editor, other sites in a new tab. */
  function onCanvasLink(href: string) {
    const target = resolveLinkTarget(href, sitePages ?? []);
    if (target.kind === "external") {
      window.open(target.url, "_blank", "noopener,noreferrer");
    } else if (target.kind === "missing") {
      setStatus(sitePages ? `/${target.path} is not a page in this site yet.` : "Open the site's pages to follow links between them.");
    } else if (target.kind === "page" && target.fileId !== draft.fileId) {
      if (dirty && !window.confirm("Leave this page with uncommitted edits?")) return;
      router.push(editorHref(target.fileId, siteId));
    }
  }

  function confirmNavigation(event: { preventDefault(): void }) {
    if (dirty && !window.confirm("Leave this page with uncommitted edits?")) event.preventDefault();
  }

  return (
    <div className="min-h-screen bg-paper text-ink" data-site-id={siteId ?? ""} data-site-name={siteName ?? ""}>
      {sandbox ? (
        <AppHeaderView
          navigation={navigation}
          context={sandbox ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <h1 className="font-semibold text-green">Sandbox</h1>
              <p className="text-ink-soft">Edits are temporary and stay in this tab.</p>
              {sandboxSignedIn ? (
                <Link href={navigation.homeHref} prefetch={false} className="underline underline-offset-2">Back to my pages</Link>
              ) : <a href="/api/auth/google" className="underline underline-offset-2">Sign in to save and publish</a>}
              <button type="button" className={buttonClass} onClick={resetSandbox}>Reset sandbox</button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-3 text-sm">
              {sitePages && sitePages.length > 1 ? (
                <details className="relative min-w-0">
                  <summary className="cursor-pointer truncate text-ink-soft hover:text-ink">
                    {draft.path === "index" ? "/" : `/${draft.path}`}
                    <span className="sr-only">. Open the page list</span>
                    <span aria-hidden="true"> · Pages</span>
                  </summary>
                  <nav aria-label="Site pages" className="absolute left-0 z-20 mt-2 grid max-h-72 w-60 max-w-[72vw] overflow-auto rounded-md border border-rule bg-paper p-1 shadow-md">
                    {sitePages.map(({ fileId, title }) => fileId === draft.fileId ? (
                      <span key={fileId} aria-current="page" className="break-words rounded-sm bg-paper-2 px-3 py-2 text-sm font-medium">{title}</span>
                    ) : (
                      <Link key={fileId} href={editorHref(fileId, siteId)} onClick={confirmNavigation} className="break-words rounded-sm px-3 py-2 text-sm hover:bg-paper-2">{title}</Link>
                    ))}
                  </nav>
                </details>
              ) : (
                <p className="min-w-0 truncate text-ink-soft" title={draft.path}>{draft.path}</p>
              )}
              {sample ? <span className="shrink-0 text-green">Sample</span> : null}
            </div>
          )}
        >
          <div
            className={`mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 ${status || conflict ? "pb-3" : ""}`}
          >
            <p role="status" aria-live="polite" className="text-sm text-ink">
              {status}
            </p>
            {conflict ? (
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  if (sample) void onReload();
                  else setReviewing(true);
                }}
              >
                {sample ? "Reload" : "Review changes"}
              </button>
            ) : null}
          </div>
        </AppHeaderView>
      ) : (
        <SiteBar
          navigation={navigation}
          siteName={siteName}
          title={`${draft.metadata.title || knownSitePages?.find((entry) => entry.fileId === draft.fileId)?.title || "Untitled"} · ${draft.path === "index" ? "/" : `/${draft.path}`}${sample ? " · Sample" : ""}`}
          pagesOpen={pagesOpen}
          onTogglePages={togglePages}
          showPages={Boolean(sitePages)}
          status={status}
          mode={viewMode}
          onMode={setViewMode}
          device={device}
          onDevice={setDevice}
          history={{ canUndo: model.history.length > 0, onUndo: undo, canRedo: model.future.length > 0, onRedo: redo }}
          commit={{ dirty, busy: committing, onCommit: () => { void onCommit(); } }}
          onSettings={() => setSettingsOpen(true)}
          publish={{ busy: publishing, onPublish: () => { void onPublish(); } }}
          action={conflict ? (
            <button type="button" className="rounded-full bg-white px-3 py-1 text-sm text-ink" onClick={() => { if (sample) void onReload(); else setReviewing(true); }}>
              {sample ? "Reload" : "Review changes"}
            </button>
          ) : undefined}
        />
      )}

      {!sandbox && showDrift && drift && !reviewing ? (
        <p role="status" className="flex flex-wrap items-center gap-3 border-b border-rule bg-paper-2 px-5 py-2 text-sm text-ink">
          <span>
            Changed in Google Docs{drift.modifiedBy ? ` by ${drift.modifiedBy}` : ""}
            {drift.modifiedTime ? ` at ${new Date(drift.modifiedTime).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}.
          </span>
          {sample ? null : (
            <button type="button" className={buttonClass} onClick={() => setReviewing(true)}>
              Review changes
            </button>
          )}
        </p>
      ) : null}
      {!sandbox && reviewing ? (
        <ImportReview
          fileId={draft.fileId}
          siteId={siteId}
          baseRevisionId={model.savedRevision}
          ops={model.pending}
          onApply={onApplyImport}
          onClose={() => setReviewing(false)}
        />
      ) : null}
      <div className="flex">
      {!sandbox && sitePages && pagesOpen ? (
        <aside id="editor-pages-panel" aria-label="Site pages" className="fixed inset-y-0 left-0 top-11 z-20 w-72 max-w-[85vw] overflow-auto border-r border-rule bg-paper p-3 shadow-md lg:sticky lg:top-11 lg:h-[calc(100vh-2.75rem)] lg:shrink-0 lg:shadow-none">
          <PagesTree current={draft.fileId} {...(siteId ? { siteId } : {})} onPagesLoaded={setKnownSitePages} />
        </aside>
      ) : null}
      <main className={`min-w-0 flex-1 bg-paper pb-24 ${sandbox ? "mx-auto max-w-6xl px-4 pt-4" : "px-4 pt-14 sm:px-0 sm:pt-0"}`}>
        <div className="mx-auto min-w-0" style={{ maxWidth: sandbox ? undefined : DEVICE_WIDTH[device] }} inert={previewing}>
          {!devMock && rendered.error ? (
            <p role="alert" className="border border-rule px-4 py-3 text-sm text-ink">
              The theme could not render this page: {rendered.error}
            </p>
          ) : (
            <PreviewFrame
              key={previewVersion}
              html={rendered.html}
              tokensCss={tokenStyle}
              nonce={nonce}
              selectedId={previewing ? null : selectedId}
              ancestorId={previewing ? null : (selectedHierarchy?.organism?.id ?? null)}
              hoverHighlight={hoverHighlight}
              focusToken={focusToken}
              onSelect={selectComponent}
              onHover={onPreviewHover}
              onNavigate={onCanvasLink}
              onText={onPreviewText}
              onLayout={setRects}
              onPointer={onPreviewPointer}
              themeSignal={themeSignal}
              themeError={inlineError}
              themeNote={themeNote}
              styleTag={styleTag}
              onStyle={(tag) => {
                if (!located?.prose || located.prose.tag === tag) return;
                edit({ op: "setTag", nodeId: located.prose.id, tag });
              }}
              onEditingChange={setEditingText}
              onFormatOpenChange={setFormatBarOpen}
              resolveLocalImage={sandbox ? resolveSandboxImage : undefined}
              overlay={previewing ? null :
                <>
                  {dragging ? null : <InsertionLayer slots={slots} nearKey={nearKey} onInsert={insertAt} />}
                  {dragging ? null : (
                    <ComponentHints
                      selected={selectedHierarchy}
                      selectedRect={actionRect ?? null}
                      selectedIsImage={Boolean(imageNode)}
                      coarsePointer={coarsePointer}
                      hideSelectedBar={!coarsePointer && formatBarOpen}
                      hovered={hoveredHierarchy}
                      hoveredRect={hoveredRect}
                      previewHoverId={previewHoverId}
                      onSelect={selectComponent}
                      onPreviewHover={setPreviewHoverId}
                    />
                  )}
                  {selectedColumns && topRect && !dragging ? (
                    <ColumnDividers block={selectedColumns} rect={topRect} onSet={(options, merge) => setColumnOptions(selectedColumns.id, options, merge)} />
                  ) : null}
                  {imageNode && imageRect && !dragging ? (
                    <ImageControls
                      node={imageNode}
                      rect={imageRect}
                      onEdit={edit}
                      onReport={setStatus}
                      storeLocalImage={sandbox ? storeSandboxImage : undefined}
                      sandboxCrop={
                        sandbox
                          ? (() => {
                              const currentId = imageNode.image?.driveFileId ?? "";
                              const info = cropInfoFor(currentId);
                              return {
                                resolveBlob: (driveFileId: string) => {
                                  const { originalId } = cropInfoFor(driveFileId);
                                  return resolveSandboxImage(`/api/media/${originalId}`);
                                },
                                initialCrop: info.crop,
                                isCropped: info.isCropped,
                                sandboxSignedIn,
                                loginHref: "/api/auth/google",
                                onApplyCrop: (blob: Blob, crop: CropRect) => {
                                  try {
                                    const newId = storeSandboxImage(blob);
                                    sandboxCropOrigins.current.set(newId, { originalId: info.originalId, crop });
                                    edit({ op: "setImage", nodeId: imageNode.id, driveFileId: newId, alt: imageNode.image?.alt ?? "" });
                                  } catch (error) {
                                    setStatus(messageOf(error));
                                  }
                                },
                                onResetCrop: () => {
                                  edit({ op: "setImage", nodeId: imageNode.id, driveFileId: info.originalId, alt: imageNode.image?.alt ?? "" });
                                },
                                onOpenChange: setCropDialogOpen,
                              };
                            })()
                          : undefined
                      }
                      onRemove={() => {
                        if (edit({ op: "removeNode", nodeId: imageNode.id })) {
                          setSelectedId(null);
                          setAnnouncement("Removed image.");
                        }
                      }}
                    />
                  ) : null}
                  {actionNode && actionRect && topSection && !(imageNode && compactChrome) ? (
                    <BlockActions
                      label={nodeLabel(actionNode)}
                      rect={actionRect}
                      resolveDrop={(x, y) =>
                        resolveDropTarget({
                          page: draft,
                          node: actionNode,
                          x,
                          y,
                          rects,
                          slots: sectionSlots,
                          canDropSibling: (slot) => siblingMoveIndex(draft, actionNode.id, slot) !== null,
                        })
                      }
                      canMoveUp={innerPlace?.kind === "cell" ? innerPlace.index > 0 : topIndex > 0}
                      canMoveDown={
                        innerPlace?.kind === "cell"
                          ? innerPlace.index < innerPlace.block.rows[innerPlace.row]![innerPlace.col]!.children.length - 1
                          : topIndex >= 0 && topIndex < topSection.children.length - 1
                      }
                      onMove={(direction) => (innerProse ? moveInner(innerProse.id, direction) : moveBlock(topSection.id, actionNode.id, direction))}
                      onDuplicate={() => (innerProse ? duplicateInner(innerProse.id) : duplicateTopNode(topSection.id, actionNode.id))}
                      onDelete={() => deleteTopNode(actionNode.id)}
                      onReorder={innerProse ? undefined : () => setReordering(true)}
                      onColumnLayout={selectedColumns ? () => setColumnSheet(true) : undefined}
                      parentOrganism={innerProse && topNode ? { label: nodeLabel(topNode), onSelect: () => selectComponent(topNode.id) } : undefined}
                      onDrop={(target) => applyDrop(actionNode.id, target)}
                      onDragChange={setDragging}
                    />
                  ) : null}
                </>
              }
            />
          )}
        </div>
      </main>
      </div>
      {changedInSheet ? (
        <p role="status" className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-sm">
          Sheet changed since last publish
        </p>
      ) : null}
      {tableError ? (
        <p role="alert" className="border-t border-red-200 bg-red-50 px-4 py-2 text-sm">
          {tableError.message}{" "}
          <button type="button" className="underline" onClick={() => void insertDataTable(tableError.slot)}>
            Retry
          </button>
        </p>
      ) : null}
      {!dataTablesAllowed ? (
        <p role="status" className="border-t px-4 py-2 text-sm">
          Data tables need a paid plan. <Link href="/orgs">Upgrade</Link> to create or edit Sheets.
        </p>
      ) : null}
      {(() => {
        const selected = selectedId ? locate(draft, selectedId) : null;
        const active = selected?.block?.name === "data-table" ? selected.block : null;
        if (!active?.dataTable) return null;
        return (
          <DataTablePanel
            fileId={draft.fileId}
            nodeId={active.id}
            table={active.dataTable}
            allowed={dataTablesAllowed}
            siteFetchJson={async (path, init) => {
              const response = await siteFetch(siteId, path, init);
              return { ok: response.ok, status: response.status, data: await readJson(response) };
            }}
            onChange={(table) => {
              const next = structuredClone(modelRef.current.draft);
              for (const section of next.sections) {
                for (const child of section.children) {
                  if (child.kind === "block" && child.id === active.id) child.dataTable = table;
                }
              }
              const state = { ...modelRef.current, draft: next };
              modelRef.current = state;
              setModel(state);
            }}
          />
        );
      })()}
      {settingsOpen ? (
        <>
          <div
            aria-hidden
            className="fixed inset-0 z-40 bg-black/25"
            onClick={() => setSettingsOpen(false)}
          />
          <aside
            aria-label="Inspector"
            role="dialog"
            aria-modal="true"
            className={
              compactChrome
                ? "fixed inset-x-0 bottom-0 z-50 flex max-h-[90vh] w-full flex-col rounded-t-2xl border border-rule bg-paper pb-[env(safe-area-inset-bottom)] shadow-xl"
                : "fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col border-l border-rule bg-paper shadow-xl"
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setSettingsOpen(false);
              }
            }}
          >
            {compactChrome ? <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-rule" aria-hidden /> : null}
            <div className="flex items-center justify-between border-b border-rule px-4 py-3">
              <h2 className="font-serif text-lg text-ink">Page settings</h2>
              <button type="button" className={`${buttonClass} min-h-11 pointer-coarse:min-h-11`} onClick={() => setSettingsOpen(false)}>
                Close
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
              <Inspector
                located={located}
                sections={draft.sections}
                theme={previewTheme}
                onEdit={edit}
                onColumnOptions={(blockId, options, merge) => setColumnOptions(blockId, options, merge)}
                presentation={hasSite ? presentation : null}
                onPresentation={(next) => {
                  void savePresentation(next);
                }}
              />
              {rendered.warnings.length > 0 ? (
                <ul className="mt-4 grid gap-1 text-xs text-ink-soft">
                  {rendered.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
              {sandbox && sandboxThemes.length > 1 ? (
                <label className="mt-6 block text-sm text-ink">
                  Theme
                  <select
                    className="mt-1 w-full border border-rule bg-paper px-2 py-1 text-sm text-ink"
                    value={sandboxTheme.manifest.name}
                    onChange={(event) => changeSandboxTheme(event.target.value)}
                  >
                    {sandboxThemes.map(({ manifest }) => (
                      <option key={manifest.name} value={manifest.name}>{manifest.name.replace(/^@pagefirst\//, "")}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {!sandbox && hasSite && themes.length > 1 ? (
                <ThemePicker current={theme.manifest.name} themes={themes} disabled={dirty} onStatus={setStatus} siteId={siteId} />
              ) : null}
              {hasSite ? <BrandPanel theme={previewTheme} brand={brand} onChange={changeBrand} /> : null}
              {!sandbox && hasSite ? <DomainsPanel siteId={siteId} /> : null}
              <MetadataEditor
                metadata={draft.metadata}
                path={draft.path}
                hasTitleSlug={hasTitleSlug}
                slugConflict={slugConflict}
                dirty={dirty}
                committing={committing}
                sandbox={sandbox}
                status={status}
                onEdit={edit}
                onCommit={() => {
                  void onCommit();
                }}
              />
            </div>
          </aside>
        </>
      ) : null}
      {previewing ? null : <EditorChip quiet={editingText} rememberPosition={!sandbox}>
        {({ close, dock, setDock }) => (
          <EditorMenu
            close={close}
            dock={dock}
            setDock={setDock}
            selection={topNode ? nodeLabel(topNode) : null}
            canInsert={chipSlot !== null}
            onInsert={(kind) => chipSlot && insertAt(chipSlot, kind)}
            canReorder={Boolean(topNode && topSection)}
            onReorder={() => setReordering(true)}
            canColumns={topNode?.kind === "block" && topNode.name === "columns"}
            onColumns={() => setColumnSheet(true)}
            onPageSettings={() => setSettingsOpen(true)}
            canUndo={model.history.length > 0}
            onUndo={undo}
            canRedo={model.future.length > 0}
            onRedo={redo}
            dirty={dirty}
            committing={committing}
            onCommit={() => {
              void onCommit();
            }}
            publishing={publishing}
            onPublish={() => {
              void onPublish();
            }}
            publicCopy={publicCopy}
            onPublicCopy={setPublicCopy}
            usage={usage ? <UsageMeter usage={usage} /> : null}
            snapshotHref={published?.previewPath ?? null}
            cloudflareHref={cloudflare}
            sandbox={sandbox}
          />
        )}
      </EditorChip>}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {columnSheet && topNode?.kind === "block" ? (
        <ColumnSheet block={topNode} onSet={(options, merge) => setColumnOptions(topNode.id, options, merge)} onClose={() => setColumnSheet(false)} />
      ) : null}
      {reordering && topSection ? (
        <ReorderSheet
          rows={topSection.children.map((child) => ({ id: child.id, label: nodeLabel(child), snippet: nodeSnippet(child) }))}
          selectedId={topNode?.id ?? null}
          onMove={(id, index) => moveNodeTo(id, topSection.id, index)}
          onClose={() => setReordering(false)}
        />
      ) : null}
    </div>
  );
}

function StyleSelect({ node, onEdit }: { node: Prose; onEdit: (op: Op) => boolean }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
      Style
      <select
        className="border border-rule bg-paper px-2 py-1 text-sm text-ink"
        value={node.tag}
        onChange={(event) => {
          const tag = event.target.value as ProseTag;
          if (tag === node.tag) return;
          onEdit({ op: "setTag", nodeId: node.id, tag });
        }}
      >
        {styleChoices(node.tag).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function ListEditor({ node, onEdit }: { node: Prose; onEdit: (op: Op) => boolean }) {
  const serialized = listText(node);
  const [value, setValue] = useState(serialized);

  useEffect(() => {
    setValue(serialized);
  }, [serialized]);

  return (
    <textarea
      aria-label={`${node.tag} text`}
      value={value}
      rows={4}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (value === serialized) return;
        const ok = onEdit({ op: "replaceText", nodeId: node.id, text: value });
        if (!ok) setValue(serialized);
      }}
      className="mt-2 min-h-24 w-full border border-rule bg-paper px-3 py-2 text-base leading-relaxed text-ink focus:border-ink focus:outline-none"
    />
  );
}

function MetadataEditor({
  metadata,
  path,
  hasTitleSlug,
  slugConflict,
  dirty,
  committing,
  sandbox,
  status,
  onEdit,
  onCommit,
}: {
  metadata: Record<string, string>;
  path: string;
  hasTitleSlug: boolean;
  slugConflict: string | null;
  dirty: boolean;
  committing: boolean;
  sandbox: boolean;
  status: string;
  onEdit: (op: Op, merge?: boolean) => boolean;
  onCommit: () => void;
}) {
  const rawSlug = metadata.slug ?? "";
  const invalidSlug = Boolean(rawSlug.trim() && !normalizeSlug(rawSlug));
  const displayPath = path === "index" ? "/" : `/${path}`;

  return (
    <details open className="mt-6 border border-rule">
      <summary className="cursor-pointer bg-paper-2 px-4 py-3 text-sm text-ink">
        Page metadata
      </summary>
      <div className="grid gap-4 border-t border-rule px-4 py-4">
        <p className="text-xs text-ink-soft">
          {sandbox
            ? "Page metadata is stored in the Doc's metadata table. Edits here stay in this tab."
            : "Stored in the Google Doc's metadata table and written when you commit."}
        </p>
        {(["title", "description"] as const).map((key) => (
          <MetaField key={key} name={key} value={metadata[key] ?? ""} onEdit={onEdit} />
        ))}
        <div className="grid gap-1.5">
          <label className="block text-sm text-ink">
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">slug</span>
            <input
              type="text"
              value={rawSlug}
              placeholder={path}
              aria-describedby="page-slug-hint"
              onChange={(event) => {
                onEdit({ op: "setMetadata", key: "slug", value: event.target.value }, true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              className="mt-2 w-full border border-rule bg-paper px-3 py-2 text-ink focus:border-ink focus:outline-none"
            />
          </label>
          <div id="page-slug-hint" className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
            <span>
              Effective URL: <code className="font-mono text-ink">{displayPath}</code>
              {!rawSlug
                ? hasTitleSlug
                  ? " (from title)"
                  : " (from file name)"
                : invalidSlug
                  ? " (invalid slug — using fallback)"
                  : null}
            </span>
            {rawSlug ? (
              <button
                type="button"
                className="underline hover:text-ink"
                onClick={() => {
                  onEdit({ op: "setMetadata", key: "slug", value: "" });
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
          {slugConflict ? <p role="alert" className="text-xs text-red-700">{slugConflict}</p> : null}
        </div>
        {!sandbox ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={buttonClass}
              disabled={!dirty || committing}
              onClick={onCommit}
            >
              {committing ? "Committing…" : "Commit to Doc"}
            </button>
            {status ? <p className="text-xs text-ink-soft">{status}</p> : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function MetaField({
  name,
  value,
  onEdit,
}: {
  name: "title" | "description";
  value: string;
  onEdit: (op: Op, merge?: boolean) => boolean;
}) {
  return (
    <label className="block text-sm text-ink">
      <span className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">{name}</span>
      <input
        type="text"
        value={value}
        onChange={(event) => {
          onEdit({ op: "setMetadata", key: name, value: event.target.value }, true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="mt-2 w-full border border-rule bg-paper px-3 py-2 text-ink focus:border-ink focus:outline-none"
      />
    </label>
  );
}

function Inspector({
  located,
  sections,
  theme,
  onEdit,
  onColumnOptions,
  presentation,
  onPresentation,
}: {
  located: Located | null;
  sections: Section[];
  theme: ThemePackage;
  onEdit: (op: Op) => boolean;
  onColumnOptions: (blockId: string, options: string[], merge: boolean) => void;
  /** Null when presentation cannot be stored (sample mode). */
  presentation: PagePresentation | null;
  onPresentation: (next: PagePresentation) => void;
}) {
  const section = located?.section ?? sections[sections.length - 1];
  const sectionNumber = section ? sections.indexOf(section) + 1 : 0;
  const { block, prose } = located ?? {};
  const declared = block ? Object.hasOwn(theme.manifest.blocks, block.name) : true;

  return (
    <div className="grid gap-5 border border-rule px-4 py-4">
      {presentation ? (
        <label className="grid gap-1 text-sm text-ink">
          <span className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">Page template</span>
          <select
            className="border border-rule bg-paper px-2 py-1 text-sm text-ink"
            value={presentation.template}
            onChange={(event) => onPresentation({ ...presentation, template: event.target.value })}
          >
            {Object.entries(theme.manifest.templates).map(([name, template]) => (
              <option key={name} value={name}>
                {template.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {!located ? (
        <p className="text-sm text-ink-soft">Template, brand, and metadata live here. Type on the page for text; use the plus between blocks to insert.</p>
      ) : null}

      {block && section ? (
        <div className="grid gap-2">
          <p className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-green">
            {block.options.length > 0 ? `${block.name} (${block.options.join(", ")})` : block.name}
            {!declared ? (
              <span className="border border-rule px-1.5 py-0.5 normal-case tracking-normal text-ink-soft">
                Not in this theme
              </span>
            ) : null}
          </p>
          {block.name === "columns" ? (
            <ColumnLayoutPanel block={block} onSet={(options, merge) => onColumnOptions(block.id, options, merge)} />
          ) : null}
        </div>
      ) : null}

      {prose ? (
        <div className="grid gap-2">
          {prose.tag === "img" ? null : <StyleSelect node={prose} onEdit={onEdit} />}
          {prose.tag === "img" ? (
            <p className="text-sm text-ink-soft">Use Image options on the page to replace, edit alt text, or remove this image.</p>
          ) : prose.tag === "ul" || prose.tag === "ol" ? (
            <ListEditor key={prose.id} node={prose} onEdit={onEdit} />
          ) : (
            <p className="text-xs text-ink-soft">Edit the text in the page.</p>
          )}
        </div>
      ) : null}

      {section ? (
        <div className="grid gap-2">
          {presentation && located && (theme.manifest.sectionStyles ?? []).length > 0 ? (
            <fieldset className="grid gap-1">
              <legend className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">
                Section {sectionNumber} style
              </legend>
              {(theme.manifest.sectionStyles ?? []).map((style) => {
                const current = presentation.sectionStyles[section.id] ?? [];
                return (
                  <label key={style} className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={current.includes(style)}
                      onChange={(event) => {
                        const nextStyles = event.target.checked
                          ? [...current, style]
                          : current.filter((value) => value !== style);
                        const sectionStyles = { ...presentation.sectionStyles, [section.id]: nextStyles };
                        if (nextStyles.length === 0) delete sectionStyles[section.id];
                        onPresentation({ ...presentation, sectionStyles });
                      }}
                    />
                    {style}
                  </label>
                );
              })}
            </fieldset>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type ChangeReportView = {
  from: { theme: string; version: string };
  to: { theme: string; version: string };
  pages: number;
  sampled: number;
  changed: number;
  overBudget: number;
  failed: number;
  diff: "pixels" | "markup";
  results: {
    fileId: string;
    path: string;
    previewPath: string | null;
    changed: boolean;
    breaches: { label: string; actual: number; limit: number; unit: string }[];
    pixelDiff: number | null;
    error: string | null;
  }[];
};

/** Republishes pages one by one, waiting out the publish rate limit. Returns the paths that failed. */
async function republish(pages: { fileId: string; path: string }[], onStatus: (message: string) => void, siteId?: string): Promise<string[]> {
  const failed: string[] = [];
  for (const [index, page] of pages.entries()) {
    onStatus(`Republishing ${index + 1} of ${pages.length}: ${page.path}`);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await siteFetch(siteId, `/api/pages/${encodeURIComponent(page.fileId)}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ public: true }),
      });
      if (response.status === 429) {
        const wait = Math.min(60, Number(response.headers.get("Retry-After")) || 10);
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        continue;
      }
      const body = (await readJson(response)) as { url?: string; warning?: string } | null;
      if (!response.ok || !body?.url) failed.push(page.path);
      break;
    }
  }
  return failed;
}

/**
 * Switches the site to another theme (#64), previewed first (#66): a sample
 * of the site's published pages is rendered with the new theme, and the
 * author sees which changed and whether any breaks a budget before applying.
 * Applying saves the new lock and republishes the site's pages; the editor
 * then reloads to pick up the new package, which is why uncommitted edits
 * block a switch.
 */
function ThemePicker({
  current,
  themes,
  disabled,
  onStatus,
  siteId,
}: {
  current: string;
  themes: AvailableTheme[];
  disabled: boolean;
  onStatus: (message: string) => void;
  siteId?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ id: string; report: ChangeReportView } | null>(null);

  async function choose(themeName: string) {
    if (themeName === current) return;
    setBusy(true);
    try {
      const response = await siteFetch(siteId, "/api/site/theme/previews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ themeName }),
      });
      const body = await readJson(response);
      if (response.ok) setPreview(body as { id: string; report: ChangeReportView });
      else onStatus(errorText(body, response));
    } catch (error) {
      onStatus(messageOf(error));
    }
    setBusy(false);
  }

  async function resolve(action: "apply" | "discard") {
    if (!preview) return;
    setBusy(true);
    try {
      const response = await siteFetch(siteId, `/api/site/theme/previews/${encodeURIComponent(preview.id)}/${action}`, { method: "POST" });
      const body = await readJson(response);
      if (!response.ok) {
        onStatus(errorText(body, response));
        setBusy(false);
        return;
      }
      if (action === "discard") {
        setPreview(null);
        onStatus("Theme change discarded.");
        setBusy(false);
        return;
      }
      const pages = (body as { republish: { fileId: string; path: string }[] }).republish;
      const failed = await republish(pages, onStatus, siteId);
      if (failed.length) {
        // Keep the message on screen; the editor picks up the new theme on the next load.
        onStatus(`Theme applied. These pages did not republish; publish them again: ${failed.join(", ")}`);
        setPreview(null);
        setBusy(false);
        return;
      }
      window.location.reload();
    } catch (error) {
      onStatus(messageOf(error));
      setBusy(false);
    }
  }

  const report = preview?.report;
  return (
    <div className="mt-6">
      <label className="block text-sm text-ink">
        Theme
        <select
          className="mt-1 w-full border border-rule bg-paper px-2 py-1 text-sm text-ink"
          value={preview ? report!.to.theme : current}
          disabled={disabled || busy || preview !== null}
          onChange={(event) => void choose(event.target.value)}
        >
          {themes.map((option) => (
            <option key={option.name} value={option.name}>
              {option.name.replace(/^@pagefirst\//, "")} {option.version}
            </option>
          ))}
        </select>
        {disabled ? <span className="mt-1 block text-xs text-ink-soft">Commit your edits before switching themes.</span> : null}
      </label>
      {report ? (
        <div className="mt-3 border border-rule px-3 py-3 text-sm text-ink" role="region" aria-label="Theme change preview">
          <p>
            {report.from.theme.replace(/^@pagefirst\//, "")} {report.from.version} to {report.to.theme.replace(/^@pagefirst\//, "")} {report.to.version}
          </p>
          <p className="mt-1 text-xs text-ink-soft">
            {report.sampled === 0
              ? "No published pages yet, so there is nothing to compare."
              : `${report.changed} of ${report.sampled} sampled pages change` +
                (report.pages > report.sampled ? ` (the site has ${report.pages})` : "") +
                `. ${report.overBudget ? `${report.overBudget} over budget.` : "All within budget."}` +
                (report.failed ? ` ${report.failed} could not render.` : "") +
                (report.diff === "markup" ? " Compared by markup." : "")}
          </p>
          <ul className="mt-2 grid gap-1 text-xs">
            {report.results.map((result) => (
              <li key={result.fileId}>
                {result.previewPath ? (
                  <a className="underline" href={result.previewPath} target="_blank" rel="noreferrer">
                    {result.path}
                  </a>
                ) : (
                  result.path
                )}{" "}
                {result.error
                  ? `could not render: ${result.error}`
                  : result.changed
                    ? `changed${result.pixelDiff !== null ? `, ${(result.pixelDiff * 100).toFixed(1)}% of pixels` : ""}`
                    : "unchanged"}
                {result.breaches.map((breach) => (
                  <span key={breach.label} className="block text-red-700">
                    Over budget: {breach.label} {breach.actual} &gt; {breach.limit} {breach.unit}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button type="button" className="border border-ink px-3 py-1" disabled={busy} onClick={() => void resolve("apply")}>
              Apply and republish
            </button>
            <button type="button" className="border border-rule px-3 py-1" disabled={busy} onClick={() => void resolve("discard")}>
              Discard
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function BrandPanel({
  theme,
  brand,
  onChange,
}: {
  theme: ThemePackage;
  brand: { tokens: TokenValues; settings: Record<string, string | number | boolean> };
  onChange: (next: { tokens: TokenValues; settings: Record<string, string | number | boolean> }) => void;
}) {
  const defs = tokenDefs(theme);
  const settings = theme.manifest.settings ?? [];
  const inputClass = "mt-1 w-full border border-rule bg-paper px-2 py-1 text-sm text-ink";
  const setToken = (name: string, value: string) => {
    const tokens = { ...brand.tokens };
    if (value === "" || value === String(defs[name]?.value)) delete tokens[name];
    else tokens[name] = value;
    onChange({ ...brand, tokens });
  };
  const setSetting = (id: string, value: string | number | boolean) => onChange({ ...brand, settings: { ...brand.settings, [id]: value } });

  return (
    <details className="mt-6 border border-rule" open>
      <summary className="cursor-pointer bg-paper-2 px-4 py-3 text-sm text-ink">Brand</summary>
      <div className="grid gap-3 border-t border-rule px-4 py-4">
        {Object.entries(defs).map(([name, def]) => {
          const value = String(brand.tokens[name] ?? def.value);
          return (
            <label key={name} className="block text-sm text-ink">
              {def.label}
              {def.type === "color" && /^#[0-9a-fA-F]{6}$/.test(value) ? (
                <input
                  type="color"
                  aria-label={def.label}
                  value={value}
                  onChange={(event) => setToken(name, event.target.value)}
                  className="mt-1 block h-8 w-16 border border-rule bg-paper"
                />
              ) : (
                <input
                  type="text"
                  aria-label={def.label}
                  defaultValue={value}
                  onBlur={(event) => setToken(name, event.target.value.trim())}
                  className={inputClass}
                />
              )}
            </label>
          );
        })}
        {settings.map((setting) => {
          const value = brand.settings[setting.id] ?? setting.default;
          if (setting.type === "boolean") {
            return (
              <label key={setting.id} className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={value === true} onChange={(event) => setSetting(setting.id, event.target.checked)} />
                {setting.label}
              </label>
            );
          }
          if (setting.type === "select") {
            return (
              <label key={setting.id} className="block text-sm text-ink">
                {setting.label}
                <select className={inputClass} value={String(value ?? "")} onChange={(event) => setSetting(setting.id, event.target.value)}>
                  {(setting.options ?? []).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          return (
            <label key={setting.id} className="block text-sm text-ink">
              {setting.label}
              <input
                type={setting.type === "number" ? "number" : setting.type === "color" ? "color" : "text"}
                defaultValue={value === undefined ? "" : String(value)}
                onBlur={(event) => setSetting(setting.id, setting.type === "number" ? Number(event.target.value) : event.target.value)}
                className={inputClass}
              />
            </label>
          );
        })}
      </div>
    </details>
  );
}

type PublishUsage = {
  plan: string;
  livePages: number;
  publishesToday: number;
  limits: { livePages: number | null; publishesPerDay: number | null };
};

/** Usage against the plan's publish limits (#195). Shown only when a limit applies; links to upgrade once either is nearly or fully used. */
function UsageMeter({ usage }: { usage: PublishUsage }) {
  const { livePages, publishesPerDay } = usage.limits;
  if (livePages === null && publishesPerDay === null) return null;
  const near = (used: number, max: number | null) => max !== null && used >= Math.ceil(max * 0.8);
  const full = (used: number, max: number | null) => max !== null && used >= max;
  const nearLimit = near(usage.livePages, livePages) || near(usage.publishesToday, publishesPerDay);
  const atLimit = full(usage.livePages, livePages) || full(usage.publishesToday, publishesPerDay);
  return (
    <p className="mt-1 max-w-[16rem] text-xs leading-snug text-ink-soft" data-testid="publish-usage">
      {livePages !== null ? `${usage.livePages} of ${livePages} live pages. ` : null}
      {publishesPerDay !== null ? `${usage.publishesToday} of ${publishesPerDay} publishes in the last 24 hours. ` : null}
      {nearLimit ? (
        <Link href="/orgs" className="text-green underline underline-offset-2">
          {atLimit ? "Upgrade to publish more" : "Upgrade for higher limits"}
        </Link>
      ) : null}
    </p>
  );
}
