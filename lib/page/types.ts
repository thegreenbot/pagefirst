/** Shared page contract. Implementers import this file and do not edit it. */

export type Page = {
  fileId: string;
  revisionId: string;
  path: string;
  metadata: Record<string, string>;
  sections: Section[];
};

export type Section = {
  id: string;
  style: string[];
  children: Node[];
};

export type Node = Prose | Block;

export type ProseTag = "h1" | "h2" | "h3" | "h4" | "p" | "ul" | "ol" | "img";

/** Inline formatting over `Prose.text` (#227). Offsets are UTF-16 code units, end exclusive. */
export type Mark = { type: "bold" | "italic" | "link"; start: number; end: number; href?: string };

export type Prose = {
  kind: "prose";
  id: string;
  tag: ProseTag;
  text?: string;
  /** Bold, italic and links in `text`. Paragraphs and headings only. */
  marks?: Mark[];
  items?: string[];
  image?: { driveFileId: string; alt: string };
};

/** Hydrated Sheets grid for a `data-table` block. Never stored in the Doc. */
export type DataTableView = {
  caption: string;
  headerRow: boolean;
  rows: string[][];
  truncated: boolean;
  sourceRows: number;
  sourceCols: number;
  truncationMessage?: string | null;
  sheetFileId?: string;
  sheetUrl?: string;
  modifiedTime?: string | null;
  gridHash?: string;
  unavailable?: boolean;
  changedSincePublish?: boolean;
  editable?: boolean;
};

export type Block = {
  kind: "block";
  id: string;
  name: string;
  options: string[];
  rows: Cell[][];
  /** Present after the server hydrates a bound Sheet. Clients must not send this on commit. */
  dataTable?: DataTableView;
};

export type Cell = {
  id: string;
  children: Prose[];
};

export type Op =
  /** `marks` omitted keeps the paragraph's marks when the text is unchanged and clears them otherwise. */
  | { op: "replaceText"; nodeId: string; text: string; marks?: Mark[] }
  | { op: "setTag"; nodeId: string; tag: ProseTag }
  | { op: "setBlockOptions"; nodeId: string; options: string[] }
  | { op: "setMetadata"; key: string; value: string }
  | { op: "insertBlock"; sectionId: string; index: number; block: Block }
  | { op: "insertProse"; sectionId: string; index: number; node: Prose }
  /** Insert a Prose node into a block cell. `row`/`col` are 0-based in `Block.rows`. */
  | { op: "insertCellProse"; blockId: string; row: number; col: number; index: number; node: Prose }
  /** `id` names the new section so later ops can use it; one is made when it is left out. */
  | { op: "insertSection"; index: number; id?: string }
  | { op: "removeNode"; nodeId: string }
  /**
   * Top-level reorder uses `toSectionId`. Reparenting a `Prose` into a block cell
   * (#433) uses `toBlockId` + `row` + `col`. `index` is counted after the node is
   * taken out, matching the original `moveNode` contract.
   */
  | { op: "moveNode"; nodeId: string; toSectionId: string; index: number }
  | { op: "moveNode"; nodeId: string; toBlockId: string; row: number; col: number; index: number }
  | { op: "setImage"; nodeId: string; driveFileId: string; alt: string };

/** True when a `moveNode` targets a block cell rather than a section. */
export function isCellMove(
  op: Extract<Op, { op: "moveNode" }>,
): op is Extract<Op, { op: "moveNode"; toBlockId: string }> {
  return "toBlockId" in op && typeof op.toBlockId === "string";
}

export type DocsRange = { startIndex?: number; endIndex?: number };

export type DocsNamedRange = {
  namedRangeId?: string;
  ranges?: DocsRange[];
};

/** A Docs inline object (picture). `contentUri` is short-lived and used to reinsert on move. */
export type DocsInlineObject = {
  objectId?: string;
  inlineObjectProperties?: {
    embeddedObject?: {
      title?: string;
      description?: string;
      imageProperties?: { contentUri?: string; sourceUri?: string };
    };
  };
};

export type DocsDocument = {
  documentId?: string;
  revisionId?: string;
  title?: string;
  body?: { content?: DocsStructuralElement[] };
  namedRanges?: Record<
    string,
    { name?: string; namedRanges?: DocsNamedRange[] }
  >;
  /** Present when the Doc has pictures; keys are inline object ids (`kix.…`). */
  inlineObjects?: Record<string, DocsInlineObject>;
};

export type DocsStructuralElement = {
  startIndex?: number;
  endIndex?: number;
  paragraph?: {
    elements?: {
      textRun?: {
        content?: string;
        textStyle?: { bold?: boolean; italic?: boolean; link?: { url?: string } };
      };
      inlineObjectElement?: { inlineObjectId?: string };
    }[];
    paragraphStyle?: { namedStyleType?: string };
    bullet?: { listId?: string };
  };
  table?: {
    rows?: {
      tableCells?: { content?: DocsStructuralElement[] }[];
    }[];
  };
};

export type PageSummary = {
  fileId: string;
  path: string;
  title: string;
  revisionId: string;
  /** Drive's last-modified time, known only for live Docs. */
  modifiedTime?: string;
  /**
   * True when the Doc was edited outside Pagefirst since the last commit,
   * publish or import (#30). Absent when Pagefirst has not touched the Doc yet.
   */
  changed?: boolean;
  /** The Drive folder the Doc sits directly in, when the provider says (#410). */
  folderId?: string;
};

/** A Doc that moved on since Pagefirst last wrote or published it (#30). */
export type ChangedInDoc = {
  /** The revision the last snapshot was taken at. */
  baseRevisionId: string;
  /** When the Doc was last modified in Drive, and by whom, when Drive says. */
  modifiedTime: string | null;
  modifiedBy: string | null;
};

export type Library = {
  sample: boolean;
  pages: PageSummary[];
};

export type PagePayload = {
  page: Page;
  sample: boolean;
  /** Set when the Doc changed outside Pagefirst since its last snapshot. */
  changedInDoc?: ChangedInDoc;
  /** Suggested edits in the Doc that no one has accepted or rejected (live Docs only). */
  pendingSuggestions?: number;
  /** Whether this site's plan may create or edit data tables. */
  dataTablesAllowed?: boolean;
  /** True when a bound Sheet changed since the last publish. */
  changedInSheet?: boolean;
};

export type CommitSuccess = {
  ok: true;
  page: Page;
  sample: boolean;
};

export type CommitFailure = {
  ok: false;
  status: number;
  /** A stable machine-readable code (see ServiceErrorCode in lib/service). */
  code?: string;
  error: string;
  page?: Page;
  /** Set on a quota refusal: seconds until the caller should retry. */
  retryAfterSeconds?: number;
};

export type CommitResult = CommitSuccess | CommitFailure;

export type PublishResult = {
  ok: true;
  sample: boolean;
  previewPath: string;
  url?: string;
};

export function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function nextRevision(current: string): string {
  const n = Number(current.replace(/\D/g, "")) || 0;
  return `r${n + 1}`;
}

export function pageTitle(page: Page): string {
  if (page.metadata.title) return page.metadata.title;
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.kind === "prose" && child.tag === "h1" && child.text) return child.text;
    }
  }
  return page.path || "Untitled";
}

export function isSafeId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,200}$/.test(value);
}

/** Ids accepted by `/api/media/[id]`: uploads (`m_*`, …) and Docs inline object ids (`kix.…`). */
export function isMediaId(value: string): boolean {
  if (isSafeId(value)) return true;
  return /^kix\.[A-Za-z0-9._-]{1,200}$/.test(value);
}
