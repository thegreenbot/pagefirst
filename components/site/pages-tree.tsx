"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { filterPageTree, folderChoices, type PageStatus, type TreeNode } from "@/lib/site/page-tree";

type Payload = { total: number; tree: TreeNode[]; error?: string };

const LABEL: Record<PageStatus, string> = { published: "Published", changed: "Changed", draft: "Draft" };
const TONE: Record<PageStatus, string> = {
  published: "bg-green/10 text-green",
  changed: "bg-amber-100 text-amber-900",
  draft: "bg-rule/60 text-ink-soft",
};

function Badge({ status }: { status: PageStatus }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${TONE[status]}`}>{LABEL[status]}</span>;
}

/** Link target for a page: the editor, in site mode so the page switcher loads. */
export const pageHref = (fileId: string) => `/edit/${encodeURIComponent(fileId)}?site=1`;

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

function PageRow({ node, current, depth, folders, onMoved }: { node: Extract<TreeNode, { type: "page" }>; current?: string; depth: number; folders: Folder[]; onMoved: () => void }) {
  const selected = node.fileId === current;
  return (
    <li className="flex items-center">
      <Link
        href={pageHref(node.fileId)}
        prefetch={false}
        aria-current={selected ? "page" : undefined}
        style={{ paddingLeft: 12 + depth * 18 }}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded py-2 pr-3 text-sm hover:bg-rule/40 ${selected ? "bg-green/10 font-medium text-ink" : "text-ink"}`}
      >
        <span className="min-w-0 flex-1 break-words">{node.path === "index" ? `${node.title} (home)` : node.title}</span>
        <Badge status={node.status} />
      </Link>
      <MoveMenu fileId={node.fileId} folders={folders.filter((folder) => folder.id !== node.folderId)} onMoved={onMoved} />
    </li>
  );
}

function Nodes({ nodes, current, depth, folders, onMoved }: { nodes: TreeNode[]; current: string | undefined; depth: number; folders: Folder[]; onMoved: () => void }) {
  return (
    <ul className="grid gap-0.5">
      {nodes.map((node) =>
        node.type === "page" ? (
          <PageRow key={node.fileId} node={node} {...(current ? { current } : {})} depth={depth} folders={folders} onMoved={onMoved} />
        ) : (
          <li key={node.id}>
            <p style={{ paddingLeft: 12 + depth * 18 }} className="pb-1 pr-3 pt-3 text-xs uppercase tracking-wide text-ink-soft">{node.name}</p>
            <Nodes nodes={node.children} current={current} depth={depth + 1} folders={folders} onMoved={onMoved} />
          </li>
        ),
      )}
    </ul>
  );
}

/** The site's pages: folders as sections, status badges, and search (#410). `current` highlights the open page. */
export function PagesTree({ current, compact = false }: { current?: string; compact?: boolean }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void fetch("/api/site/pages", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json()) as Payload;
        if (!live) return;
        if (!response.ok) setError(body.error ?? "Could not load your pages.");
        else setData(body);
      })
      .catch(() => live && setError("Could not load your pages."));
    return () => {
      live = false;
    };
  }, [reload]);

  const folders = useMemo(() => (data ? folderChoices(data.tree) : []), [data]);
  const shown = useMemo(() => (data ? filterPageTree(data.tree, search) : []), [data, search]);

  if (error) return <p className="text-sm text-ink-soft">{error}</p>;
  if (!data) return <p className="text-sm text-ink-soft">Loading pages…</p>;
  return (
    <div className="grid gap-2">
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
        <p className="px-1 text-sm text-ink-soft">{data.total === 0 ? "No pages yet. Create one from your library." : "No pages match."}</p>
      ) : (
        <Nodes nodes={shown} current={current} depth={0} folders={folders} onMoved={() => setReload((n) => n + 1)} />
      )}
    </div>
  );
}
