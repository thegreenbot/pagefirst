"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { DataTableView } from "@/lib/page/types";
import { DATA_TABLE_MAX_COLS, DATA_TABLE_MAX_ROWS } from "@/lib/data-tables/limits";

type Conflict = {
  message: string;
  editor: { headerRow: boolean; rows: string[][] };
  sheet: { headerRow: boolean; rows: string[][] };
};

export function DataTablePanel({
  fileId,
  nodeId,
  table,
  allowed,
  siteFetchJson,
  onChange,
}: {
  fileId: string;
  nodeId: string;
  table: DataTableView;
  allowed: boolean;
  siteFetchJson: (path: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; data: unknown }>;
  onChange: (table: DataTableView) => void;
}) {
  const [rows, setRows] = useState(table.rows.map((row) => [...row]));
  const [headerRow, setHeaderRow] = useState(table.headerRow);
  const [status, setStatus] = useState("");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const dirty = useMemo(() => JSON.stringify({ headerRow, rows }) !== JSON.stringify({ headerRow: table.headerRow, rows: table.rows }), [headerRow, rows, table]);

  function setCell(r: number, c: number, value: string) {
    setRows((current) => current.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? value : cell)) : row)));
  }

  async function save(force = false) {
    setStatus("Saving…");
    const result = await siteFetchJson(`/api/pages/${fileId}/data-tables/${nodeId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ headerRow, rows, baseModifiedTime: table.modifiedTime, baseGridHash: table.gridHash, force }),
    });
    if (result.status === 409 && result.data && typeof result.data === "object") {
      const body = result.data as Conflict;
      setConflict(body);
      setStatus(body.message);
      return;
    }
    if (!result.ok) {
      setStatus(typeof result.data === "object" && result.data && "error" in result.data ? String((result.data as { error: string }).error) : "Could not save the table.");
      return;
    }
    const next = (result.data as { table: DataTableView }).table;
    setRows(next.rows.map((row) => [...row]));
    setHeaderRow(next.headerRow);
    setConflict(null);
    setStatus("Saved.");
    onChange(next);
  }

  async function refresh() {
    setStatus("Refreshing…");
    const result = await siteFetchJson(`/api/pages/${fileId}/data-tables/${nodeId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "refresh", editorDirty: dirty, editorGridHash: table.gridHash }),
    });
    if (result.status === 409 && result.data && typeof result.data === "object") {
      setConflict(result.data as Conflict);
      setStatus((result.data as Conflict).message);
      return;
    }
    if (!result.ok) {
      setStatus("Could not refresh the Sheet.");
      return;
    }
    const next = (result.data as { table: DataTableView }).table;
    setRows(next.rows.map((row) => [...row]));
    setHeaderRow(next.headerRow);
    setConflict(null);
    setStatus("Refreshed from Google Sheets.");
    onChange(next);
  }

  async function recover(action: "recreate" | "relink") {
    const sheetFileId = action === "relink" ? window.prompt("Paste the Google Sheet file id to relink") : undefined;
    if (action === "relink" && !sheetFileId) return;
    const result = await siteFetchJson(`/api/pages/${fileId}/data-tables/${nodeId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, sheetFileId }),
    });
    if (!result.ok) {
      setStatus("Could not recover the Sheet.");
      return;
    }
    const next = (result.data as { table: DataTableView }).table;
    setRows(next.rows.map((row) => [...row]));
    setHeaderRow(next.headerRow);
    onChange(next);
    setStatus(action === "recreate" ? "Sheet recreated." : "Sheet relinked.");
  }

  const cols = Math.max(1, ...rows.map((row) => row.length));

  return (
    <section aria-label="Data table" className="border-t border-neutral-200 bg-white p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <strong>{table.caption || "Data table"}</strong>
        {table.changedSincePublish ? <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-900">Sheet changed since last publish</span> : null}
        {table.truncated ? <span className="rounded bg-amber-100 px-2 py-0.5">{table.truncationMessage}</span> : null}
        {table.sheetUrl ? (
          <a className="underline" href={table.sheetUrl} target="_blank" rel="noreferrer">
            Open in Google Sheets
          </a>
        ) : null}
        <button type="button" className="rounded border px-2 py-1" onClick={() => void refresh()}>
          Refresh
        </button>
        {allowed && !table.unavailable ? (
          <button type="button" className="rounded border px-2 py-1" onClick={() => void save()} disabled={!dirty}>
            Save table
          </button>
        ) : null}
      </div>
      {!allowed ? (
        <p role="status">
          Data tables need a paid plan. <Link href="/orgs">Upgrade</Link> to edit this table. Publishing still uses the last frozen snapshot.
        </p>
      ) : null}
      {table.unavailable ? (
        <div role="alert" className="mb-2 rounded border border-red-200 bg-red-50 p-2">
          <p>Sheet unavailable.</p>
          <div className="mt-1 flex gap-2">
            <button type="button" className="rounded border px-2 py-1" onClick={() => void recover("relink")}>
              Relink
            </button>
            <button type="button" className="rounded border px-2 py-1" onClick={() => void recover("recreate")}>
              Recreate
            </button>
          </div>
        </div>
      ) : null}
      {conflict ? (
        <div role="alertdialog" aria-label="Sheet conflict" className="mb-2 rounded border border-amber-300 bg-amber-50 p-2">
          <p>{conflict.message}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <button type="button" className="rounded border px-2 py-1" onClick={() => void save(true)}>
              Overwrite Sheet with my edits
            </button>
            <button
              type="button"
              className="rounded border px-2 py-1"
              onClick={() => {
                setRows(conflict.sheet.rows.map((row) => [...row]));
                setHeaderRow(conflict.sheet.headerRow);
                setConflict(null);
                setStatus("Loaded Sheet changes.");
              }}
            >
              Load Sheet changes
            </button>
            {table.sheetUrl ? (
              <a className="rounded border px-2 py-1" href={table.sheetUrl} target="_blank" rel="noreferrer">
                Open in Google Sheets
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="mb-2 flex flex-wrap gap-2">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={headerRow} disabled={!allowed} onChange={(event) => setHeaderRow(event.target.checked)} />
          Header row
        </label>
        <button type="button" disabled={!allowed || rows.length >= DATA_TABLE_MAX_ROWS} onClick={() => setRows((current) => [...current, Array.from({ length: cols }, () => "")])}>
          Add row
        </button>
        <button type="button" disabled={!allowed || rows.length <= 1} onClick={() => setRows((current) => current.slice(0, -1))}>
          Remove row
        </button>
        <button
          type="button"
          disabled={!allowed || cols >= DATA_TABLE_MAX_COLS}
          onClick={() => setRows((current) => current.map((row) => [...row, ""]))}
        >
          Add column
        </button>
        <button type="button" disabled={!allowed || cols <= 1} onClick={() => setRows((current) => current.map((row) => row.slice(0, -1)))}>
          Remove column
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="border p-0">
                    <input
                      aria-label={`Row ${r + 1} column ${c + 1}`}
                      className="w-28 px-1 py-0.5"
                      value={cell}
                      disabled={!allowed || !!table.unavailable}
                      onChange={(event) => setCell(r, c, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          const next = event.currentTarget.closest("tr")?.nextElementSibling?.querySelector("input");
                          next?.focus();
                        }
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {status ? <p role="status">{status}</p> : null}
    </section>
  );
}
