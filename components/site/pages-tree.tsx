"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { filterPageTree, type PageStatus, type TreeNode } from "@/lib/site/page-tree";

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

function PageRow({ node, current, depth }: { node: Extract<TreeNode, { type: "page" }>; current?: string; depth: number }) {
  const selected = node.fileId === current;
  return (
    <li>
      <Link
        href={pageHref(node.fileId)}
        prefetch={false}
        aria-current={selected ? "page" : undefined}
        style={{ paddingLeft: 12 + depth * 18 }}
        className={`flex items-center gap-2 rounded py-2 pr-3 text-sm hover:bg-rule/40 ${selected ? "bg-green/10 font-medium text-ink" : "text-ink"}`}
      >
        <span className="min-w-0 flex-1 break-words">{node.path === "index" ? `${node.title} (home)` : node.title}</span>
        <Badge status={node.status} />
      </Link>
    </li>
  );
}

/** The site's pages: folders as sections, status badges, and search (#410). `current` highlights the open page. */
export function PagesTree({ current, compact = false }: { current?: string; compact?: boolean }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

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
  }, []);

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
        <ul className={compact ? "grid gap-0.5" : "grid gap-0.5"}>
          {shown.map((node) =>
            node.type === "page" ? (
              <PageRow key={node.fileId} node={node} {...(current ? { current } : {})} depth={0} />
            ) : (
              <li key={node.id}>
                <p className="px-3 pb-1 pt-3 text-xs uppercase tracking-wide text-ink-soft">{node.name}</p>
                <ul className="grid gap-0.5">
                  {node.children.map((child) => (
                    <PageRow key={child.fileId} node={child} {...(current ? { current } : {})} depth={1} />
                  ))}
                </ul>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
