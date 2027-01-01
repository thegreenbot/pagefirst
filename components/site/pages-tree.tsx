"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { FolderPicker } from "@/components/site/folder-picker";
import { filterPageTree, folderChoices, pagesInTree, type PageStatus, type SlugCollision, type TreeNode } from "@/lib/site/page-tree";
import { editorHref, isSiteId } from "@/lib/site/ids";

type Payload = {
  total: number;
  tree: TreeNode[];
  collisions?: SlugCollision[];
  error?: string;
  siteId?: string;
  siteName?: string;
  folderId?: string | null;
  folderName?: string | null;
  unbound?: boolean;
  needsPicker?: boolean;
  canChangeFolder?: boolean;
};

const formatPagePath = (path: string) => (path === "index" ? "/" : `/${path}`);

const LABEL: Record<PageStatus, string> = { published: "Published", changed: "Changed", draft: "Draft" };
const TONE: Record<PageStatus, string> = {
  published: "bg-green/10 text-green",
  changed: "bg-amber-100 text-amber-900",
  draft: "bg-rule/60 text-ink-soft",
};

function Badge({ status }: { status: PageStatus }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${TONE[status]}`}>{LABEL[status]}</span>;
}

/** Link target for a page: the editor, scoped to this site so publish cannot hit another site. */
export const pageHref = (fileId: string, siteId?: string) => editorHref(fileId, siteId);

type Folder = { id: string; name: string };

/** Per-page "Move to..." menu: the site's folders, as listed in the tree (#410). */
function MoveMenu({ fileId, folders, onMoved }: { fileId: string; folders: Folder[]; onMoved: () => void }) {
  const [message, setMessage] = useState("");
  if (folders.length === 0) return null;
  async function move(folderId: string) {
    setMessage("Moving…");
    const response = await fetch(`/api/pages/${encodeURIComponent(fileId)}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    if (response.ok) onMoved();
    else setMessage(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "Could not move the page.");
  }
  return (
    <details className="relative shrink-0">
      <summary aria-label="Move to…" className="cursor-pointer list-none rounded px-2 py-2 text-ink-soft hover:bg-rule/40 hover:text-ink">⋯</summary>
      <div className="absolute right-0 z-10 mt-1 grid w-48 gap-0.5 rounded-md border border-rule bg-paper p-1 shadow-md">
        <p className="px-3 pt-1 text-xs uppercase tracking-wide text-ink-soft">Move to…</p>
        {folders.map((folder) => (
          <button key={folder.id} type="button" className="break-words rounded-sm px-3 py-2 text-left text-sm hover:bg-paper-2" onClick={() => void move(folder.id)}>
            {folder.name}
          </button>
        ))}
        {message ? <p role="status" className="px-3 py-1 text-xs text-ink-soft">{message}</p> : null}
      </div>
    </details>
  );
}

function PageRow({ node, current, depth, folders, onMoved, siteId }: { node: Extract<TreeNode, { type: "page" }>; current?: string; depth: number; folders: Folder[]; onMoved: () => void; siteId?: string }) {
  const selected = node.fileId === current;
  return (
    <li className="flex items-center">
      <Link
        href={pageHref(node.fileId, siteId)}
        prefetch={false}
        aria-current={selected ? "page" : undefined}
        style={{ paddingLeft: 12 + depth * 18 }}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded py-2 pr-3 text-sm hover:bg-rule/40 ${selected ? "bg-green/10 font-medium text-ink" : "text-ink"}`}
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="break-words">{node.path === "index" ? `${node.title} (home)` : node.title}</span>
          <span className="truncate text-xs text-ink-soft">{formatPagePath(node.path)}</span>
        </span>
        {node.duplicateSlug ? (
          <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800">Duplicate slug</span>
        ) : null}
        <Badge status={node.status} />
      </Link>
      <MoveMenu fileId={node.fileId} folders={folders.filter((folder) => folder.id !== node.folderId)} onMoved={onMoved} />
    </li>
  );
}

function Nodes({ nodes, current, depth, folders, onMoved, siteId }: { nodes: TreeNode[]; current: string | undefined; depth: number; folders: Folder[]; onMoved: () => void; siteId?: string }) {
  return (
    <ul className="grid gap-0.5">
      {nodes.map((node) =>
        node.type === "page" ? (
          <PageRow key={node.fileId} node={node} {...(current ? { current } : {})} depth={depth} folders={folders} onMoved={onMoved} siteId={siteId} />
        ) : (
          <li key={node.id}>
            <p style={{ paddingLeft: 12 + depth * 18 }} className="pb-1 pr-3 pt-3 text-xs uppercase tracking-wide text-ink-soft">{node.name}</p>
            <Nodes nodes={node.children} current={current} depth={depth + 1} folders={folders} onMoved={onMoved} siteId={siteId} />
          </li>
        ),
      )}
    </ul>
  );
}

function DriveFileNote() {
  return (
    <p className="mt-4 border-t border-rule pt-4 text-sm text-ink-soft">
      Pagefirst only sees Docs it created or Docs you&apos;ve opened here. Use Open a Google Doc above for an existing Doc in this folder.
    </p>
  );
}

/** The site's pages: folders as sections, status badges, and search (#410). `current` highlights the open page. */
export function PagesTree({
  current,
  compact = false,
  siteId,
  workspace = false,
  onPagesLoaded,
}: {
  current?: string;
  compact?: boolean;
  siteId?: string;
  workspace?: boolean;
  onPagesLoaded?: (pages: { fileId: string; title: string; path: string }[]) => void;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [reload, setReload] = useState(0);
  const onPagesLoadedRef = useRef(onPagesLoaded);
  onPagesLoadedRef.current = onPagesLoaded;

  const pagesUrl = siteId
    ? `/api/site/pages?siteId=${encodeURIComponent(siteId)}${workspace ? "" : "&scope=editor"}`
    : "/api/site/pages";

  useEffect(() => {
    let live = true;
    void fetch(pagesUrl, { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json()) as Payload;
        if (!live) return;
        if (!response.ok) setError(body.error ?? "Could not load your pages.");
        else {
          setError("");
          setData(body);
          onPagesLoadedRef.current?.(pagesInTree(body.tree));
        }
      })
      .catch(() => live && setError("Could not load your pages."));
    return () => {
      live = false;
    };
  }, [reload, pagesUrl]);

  useEffect(() => {
    const onChanged = () => setReload((n) => n + 1);
    window.addEventListener("pagefirst:pages-changed", onChanged);
    return () => window.removeEventListener("pagefirst:pages-changed", onChanged);
  }, []);

  const folders = useMemo(() => (data ? folderChoices(data.tree) : []), [data]);
  const shown = useMemo(() => (data ? filterPageTree(data.tree, search) : []), [data, search]);

  function refresh() {
    setReload((n) => n + 1);
  }

  if (error) return <p role="alert" className="text-sm text-ink-soft">{error}</p>;
  if (!data) return <p className="text-sm text-ink-soft">Loading pages…</p>;

  const bound = Boolean(data.folderId) && !data.unbound;
  const showSetup = workspace && data.unbound;
  const showGrant = workspace && data.needsPicker;

  return (
    <div className="grid gap-2">
      {workspace ? (
        <div className="mb-2">
          {bound ? (
            <p className="text-sm text-ink">
              Drive folder: <span className="font-medium">{data.folderName ?? data.folderId}</span>
            </p>
          ) : null}
          {data.canChangeFolder && bound && siteId ? (
            <div className="mt-3">
              <FolderPicker siteId={siteId} label="Change folder" onBound={refresh} />
            </div>
          ) : null}
        </div>
      ) : null}

      {showGrant && siteId ? (
        <div className="rounded-md border border-rule bg-paper-2 p-4">
            <p className="text-sm text-ink">This Google account cannot see this site&apos;s Drive folder yet.</p>
          <div className="mt-3">
            <FolderPicker siteId={siteId} label="Grant Drive access to this site's folder" onBound={refresh} primary />
          </div>
        </div>
      ) : null}

      {showSetup && siteId ? (
        <div className="rounded-md border border-rule p-4">
          <h2 className="text-base font-medium text-ink">Choose a Google Drive folder for this site</h2>
          <p className="mt-1 text-sm text-ink-soft">Pick the folder whose Docs belong to this site. Pagefirst uses the non-sensitive drive.file permission, so it only sees Docs it created or that you open here.</p>
          {data.canChangeFolder ? (
            <div className="mt-3">
              <FolderPicker siteId={siteId} label="Choose Drive folder" onBound={refresh} primary />
            </div>
          ) : (
            <p className="mt-3 text-sm text-ink-soft">Ask a site admin to choose the Drive folder.</p>
          )}
        </div>
      ) : null}

      {!showSetup || data.total > 0 ? (
        <>
          {data.collisions && data.collisions.length > 0 ? (
            <div role="alert" className="grid gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
              <p className="font-medium">Duplicate page slugs</p>
              {data.collisions.map((collision) => (
                <p key={collision.path}>
                  <code className="font-mono">{formatPagePath(collision.path)}</code> is used by{" "}
                  {collision.pages.map((entry) => entry.title).join(", ")}.
                </p>
              ))}
            </div>
          ) : null}
          <label className="sr-only" htmlFor="pages-search">Search pages</label>
          <input
            id="pages-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={`Search ${data.total} ${data.total === 1 ? "page" : "pages"}`}
            className="w-full border border-rule bg-paper px-3 py-2 text-sm text-ink"
          />
          {shown.length === 0 ? (
            <p className="px-1 text-sm text-ink-soft">{data.total === 0 ? (bound ? "No pages in this folder yet." : "No pages yet. Create one from your library.") : "No pages match."}</p>
          ) : (
            <Nodes nodes={shown} current={current} depth={0} folders={folders} onMoved={refresh} siteId={siteId ?? (isSiteId(data.siteId) ? data.siteId : undefined)} />
          )}
        </>
      ) : null}

      {workspace && bound && !data.needsPicker ? <DriveFileNote /> : null}
    </div>
  );
}
