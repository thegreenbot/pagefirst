import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { createHash } from "node:crypto";
import { query } from "@/lib/db/client";
import type { RenderContext } from "./theme-config";

/**
 * Rendering is a pure function of a page revision, the published path, the
 * theme version and the site config (#67, #452), so each output has a key:
 * hash(revisionId + path + themeIntegrity + siteConfigHash). A page already
 * published under the same key at the same path is not rendered or uploaded
 * again. Drive renames change `page.path` without bumping Docs `revisionId`.
 */

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const sorted = (record: Record<string, unknown>) => Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** Everything in the render context that changes the bytes: config, and the page's presentation. */
export function siteConfigHash(context: Pick<RenderContext, "config" | "presentation" | "beacon">): string {
  const { config, presentation, beacon } = context;
  return sha(
    JSON.stringify([
      config
        ? [config.themeName, config.versionRange, sorted(config.tokens), sorted(config.settings), config.customCss, sorted(config.templateOverrides), [...config.locks].sort()]
        : null,
      presentation ? [presentation.template, sorted(presentation.sectionStyles)] : null,
      beacon ? [beacon.endpoint, beacon.site] : null,
    ]),
  );
}

export function renderKey(revisionId: string, context: RenderContext, dataTables = "", path = ""): string {
  return sha([revisionId, path, context.config?.lock.integrity ?? context.theme.manifest.name + "@" + context.theme.manifest.version, siteConfigHash(context), dataTables].join("\0"));
}

/** True when the page's latest public publish used this exact key at this path. */
export async function isCurrentRender(siteId: string, fileId: string, key: string, provider: ProviderId = GOOGLE_PROVIDER, path?: string): Promise<boolean> {
  const rows = await query<{ render_key: string | null; path: string }>("SELECT render_key, path FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3", [siteId, fileId, provider]);
  if (!rows[0] || rows[0].render_key !== key) return false;
  // Path is also checked on its own so a Drive rename cannot hit public:unchanged
  // even if an older render_key was stored without the path (#452).
  return path === undefined || rows[0].path === path;
}

export async function recordRenderKey(siteId: string, fileId: string, key: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<void> {
  await query("UPDATE site_pages SET render_key = $3 WHERE site_id = $1 AND file_id = $2 AND provider = $4", [siteId, fileId, key, provider]);
}
