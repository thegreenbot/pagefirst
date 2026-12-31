export const MAX_SEGMENT_LENGTH = 128;
export const MAX_PATH_SEGMENTS = 16;

type SectionLike = {
  children: readonly { kind: string; tag?: string; text?: string }[];
};

/** Turns a string into one URL-safe path segment (capped to the Worker's 128-char limit). */
export function slugSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SEGMENT_LENGTH)
    .replace(/-+$/, "");
}

export function slugify(value: string): string {
  return slugSegment(value) || "page";
}

/**
 * Normalizes an explicit slug override (e.g. from `metadata.slug`).
 * Supports `/` and `index` for the site root and multi-segment relative paths
 * while rejecting empty or punctuation-only values.
 */
export function normalizeSlug(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\/+$/.test(trimmed)) return "index";
  const withoutExt = trimmed.replace(/\/+$/, "").replace(/\.html?$/i, "");
  if (/^\/+$/.test(withoutExt)) return "index";
  const segments = withoutExt
    .split("/")
    .map((part) => slugSegment(part))
    .filter((part) => part.length > 0)
    .slice(0, MAX_PATH_SEGMENTS);
  return segments.length > 0 ? segments.join("/") : null;
}

/** Text of the first top-level `<h1>` with non-empty content, if present. */
export function firstHeadingText(sections: readonly SectionLike[]): string | null {
  for (const section of sections) {
    for (const child of section.children) {
      if (child.kind === "prose" && child.tag === "h1") {
        const text = child.text?.trim() ?? "";
        if (text) return text;
      }
    }
  }
  return null;
}

/**
 * Resolves a page's URL path in priority order (#450):
 * 1. Explicit `metadata.slug` override (`/` and `index` map to `"index"`).
 * 2. Slugified page title (`metadata.title` or first `<h1>`).
 * 3. Slugified Drive/OneDrive filename (`docTitle`).
 * 4. Optional `fallbackPath`, or `"index"`.
 */
export function resolvePagePath(input: {
  metadata?: Readonly<Record<string, string>>;
  sections?: readonly SectionLike[];
  docTitle?: string | null;
  fallbackPath?: string | null;
}): string {
  const explicitRaw = input.metadata?.slug;
  if (explicitRaw) {
    const explicit = normalizeSlug(explicitRaw);
    if (explicit) return explicit;
  }
  const metaTitleRaw = input.metadata?.title;
  if (metaTitleRaw) {
    const metaTitle = slugSegment(metaTitleRaw);
    if (metaTitle) return metaTitle;
  }
  const heading = input.sections ? firstHeadingText(input.sections) : null;
  if (heading) {
    const headingSlug = slugSegment(heading);
    if (headingSlug) return headingSlug;
  }
  if (input.docTitle) {
    const fileSlug = slugSegment(input.docTitle);
    if (fileSlug) return fileSlug;
  }
  if (input.fallbackPath) {
    const fallback = normalizeSlug(input.fallbackPath);
    if (fallback) return fallback;
  }
  return "index";
}
