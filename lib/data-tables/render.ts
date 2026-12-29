import { escapeHtml } from "@/lib/theme/engine";
import { safeHref } from "@/lib/page/marks";
import type { DataTableView } from "@/lib/page/types";

export const DATA_TABLE_CSS = `.pf-data-table{margin:1.25rem 0}.pf-data-table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}.pf-data-table table{border-collapse:collapse;width:max-content;min-width:100%}.pf-data-table caption{caption-side:top;text-align:left;font-weight:600;margin-bottom:.5rem}.pf-data-table th,.pf-data-table td{border:1px solid color-mix(in srgb, currentColor 25%, transparent);padding:.4rem .6rem;text-align:left;vertical-align:top}.pf-data-table th{font-weight:600}.pf-data-table-note{font-size:.875rem;opacity:.8;margin:.35rem 0 0}`;

function cellHtml(value: string, header: boolean, scope?: "col" | "row"): string {
  const tag = header ? "th" : "td";
  const scopeAttr = header && scope ? ` scope="${scope}"` : "";
  const trimmed = value.trim();
  const inner = safeHref(trimmed) ? `<a href="${escapeHtml(trimmed)}">${escapeHtml(value)}</a>` : escapeHtml(value);
  return `<${tag}${scopeAttr}>${inner}</${tag}>`;
}

/** Semantic table for a hydrated data-table block. Values are escaped; links go through safeHref. */
export function renderDataTableHtml(view: DataTableView, options: { id?: string } = {}): string {
  const caption = view.caption || "Data table";
  const id = options.id ? ` data-pf-id="${escapeHtml(options.id)}"` : "";
  const notes: string[] = [];
  if (view.unavailable) notes.push("Sheet unavailable. Showing the last published table.");
  if (view.truncated) notes.push(view.truncationMessage ?? "Showing the first 50 rows × 12 columns.");
  if (view.changedSincePublish) notes.push("Sheet changed since last publish.");
  const rows = view.rows.length ? view.rows : [[""]];
  const header = view.headerRow && rows.length > 0;
  const bodyRows = header ? rows.slice(1) : rows;
  const head = header ? `<thead><tr>${rows[0]!.map((cell) => cellHtml(cell, true, "col")).join("")}</tr></thead>` : "";
  const body = `<tbody>${(header ? bodyRows : rows).map((row) => `<tr>${row.map((cell) => cellHtml(cell, false)).join("")}</tr>`).join("")}</tbody>`;
  const note = notes.length ? `<p class="pf-data-table-note">${escapeHtml(notes.join(" "))}</p>` : "";
  return `<figure class="pf-data-table"${id}><div class="pf-data-table-scroll"><table><caption>${escapeHtml(caption)}</caption>${head}${body}</table></div>${note}</figure>`;
}
