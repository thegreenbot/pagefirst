import type { ContentProvider } from "@/lib/content/provider";
import type { Page } from "@/lib/page/types";
import { recordSnapshot, type SnapshotSource } from "@/lib/snapshots/store";
import type { ServiceContext } from "./context";

/**
 * Stores a snapshot of a live page after a commit, public publish or import
 * (#29). Best effort: a failure here is logged and never reaches the caller,
 * so a Doc that was written is never reported as failed.
 */
export async function snapshotPage(ctx: ServiceContext, provider: ContentProvider, page: Page, source: SnapshotSource, extra: { importId?: string | null } = {}): Promise<void> {
  try {
    const { accessToken, provider: sourceProvider } = ctx.source;
    const meta = accessToken ? await provider.metadata?.(accessToken, page.fileId).catch(() => null) : null;
    await recordSnapshot({
      page, provider: sourceProvider, source, actorSub: ctx.actor.sub,
      docModifiedTime: meta?.modifiedTime ?? null, modifiedBy: meta?.modifiedBy ?? null, importId: extra.importId ?? null,
    });
  } catch (error) {
    console.error("snapshot failed", ctx.requestId, error instanceof Error ? error.name : "unknown");
  }
}
