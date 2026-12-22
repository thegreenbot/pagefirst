/** Where a link clicked in the editor canvas should go (#412). Pure, so it can be tested without a browser. */
export type LinkTarget =
  | { kind: "page"; fileId: string }
  | { kind: "missing"; path: string }
  | { kind: "external"; url: string }
  | { kind: "ignore" };

type SitePath = { fileId: string; path: string };

/** `/about/`, `about.html`, `./about?x=1#top` all become `about`; the home page is `index`. */
function normalizePath(raw: string): string {
  const bare = raw.split(/[?#]/, 1)[0] ?? "";
  const trimmed = bare.replace(/^(\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.html?$/i, "");
  return trimmed === "" ? "index" : trimmed;
}

export function resolveLinkTarget(href: string, pages: SitePath[]): LinkTarget {
  const value = href.trim();
  if (!value || value.startsWith("#")) return { kind: "ignore" };
  if (/^https?:\/\//i.test(value)) return { kind: "external", url: value };
  // mailto:, tel:, javascript:, data:, protocol-relative: not ours to follow.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return { kind: "ignore" };
  const path = normalizePath(value);
  const page = pages.find((entry) => normalizePath(entry.path) === path);
  return page ? { kind: "page", fileId: page.fileId } : { kind: "missing", path };
}
