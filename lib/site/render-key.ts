import { GOOGLE_PROVIDER, type ProviderId } from "@/lib/content/provider";
import { createHash } from "node:crypto";
import { query } from "@/lib/db/client";
import type { RenderContext } from "./theme-config";

/**
 * Rendering is a pure function of a page revision, the theme version and the
 * site config (#67), so each output has a key: hash(revisionId + themeIntegrity
 * + siteConfigHash). A page already published under the same key is not
 * rendered or uploaded again.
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

export function renderKey(revisionId: string, context: RenderContext, dataTables = ""): string {
  return sha([revisionId, context.config?.lock.integrity ?? context.theme.manifest.name + "@" + context.theme.manifest.version, siteConfigHash(context), dataTables].join("\0"));
}

/** True when the page's latest public publish used this exact key (and path when given). */
export async function isCurrentRender(
  siteId: string,
  fileId: string,
  key: string,
  provider: ProviderId = GOOGLE_PROVIDER,
  expectedPath?: string,
): Promise<boolean> {
  const rows = await query<{ render_key: string | null; path: string }>(
    "SELECT render_key, path FROM site_pages WHERE site_id = $1 AND file_id = $2 AND provider = $3",
    [siteId, fileId, provider],
  );
  const row = rows[0];
  if (!row || row.render_key !== key) return false;
  if (expectedPath !== undefined && row.path !== expectedPath) return false;
  return true;
}

export async function recordRenderKey(siteId: string, fileId: string, key: string, provider: ProviderId = GOOGLE_PROVIDER): Promise<void> {
  await query("UPDATE site_pages SET render_key = $3 WHERE site_id = $1 AND file_id = $2 AND provider = $4", [siteId, fileId, key, provider]);
}
