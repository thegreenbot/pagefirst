import { pageTitle, type PublishResult } from "@/lib/page/types";
import { renderPageHtml } from "@/lib/page/render";
import { encodeMissing, planImages, recordSiteRenditions, siteHasRenditions } from "@/lib/publish/images";
import { mediaOwnerKey } from "@/lib/media";
import { contentImageReader } from "@/lib/publish/doc-images";
import { readPreviewAsset, savePreview, savePreviewAssets } from "@/lib/publish/preview";
import { findPublishedPathConflict, publicSiteHostname, publishToSite, retireMovedPath, sitePublishingEnabled, unpublishFromSite } from "@/lib/publish/sites";
import { memorySitePagesEnabled } from "@/lib/site/memory-pages";
import { isCurrentRender, recordRenderKey, renderKey } from "@/lib/site/render-key";
import { renderContextFor, siteForOwner } from "@/lib/site/theme-config";
import { budgetWarnings, readSitePolicy } from "@/lib/site/theme-policy";
import { databaseConfigured } from "@/lib/db/client";
import { recordSitePage } from "@/lib/site/theme-preview";
import { latestSnapshot } from "@/lib/snapshots/store";
import { reservePublish, PublishLimitError } from "@/lib/tenant/limits";
import { requireScope, ServiceError, type ServiceContext } from "./context";
import { getPage } from "./pages";
import { freezePageDataTables } from "./data-tables";
import { providerFor } from "./provider";
import { snapshotPage } from "./snapshots";

export type PublishResponse = PublishResult & { warning?: string; unchanged?: boolean };

export type PublishOptions = {
  /** Publish a copy to the site's public address, not only a preview. */
  public?: boolean;
  /** Refuse unless the Doc is still at this revision. */
  revisionId?: string;
  /** The import this publish follows, recorded on the snapshot and in the audit entry (#34). */
  importId?: string;
  /** Publish even though the Doc has pending suggested edits, which the published page will not include. */
  allowSuggestions?: boolean;
};

/** What an adapter records in the audit log for this call. */
export type PublishAudit = {
  outcome: "ok" | "denied" | "error";
  errorCode: string | null;
  siteId: string | null;
  resultRevisionId: string;
  pagePath: string | null;
  importId?: string | null;
};

export type PublishOutcome = { response: PublishResponse; audit: PublishAudit };

/**
 * Renders a page and stores a preview, then optionally publishes it. Throws
 * `not_found` for an unknown page, `conflict` when `revisionId` is stale and
 * `forbidden` when the credential lacks the scope.
 */
export async function publish(ctx: ServiceContext, fileId: string, options: PublishOptions = {}): Promise<PublishOutcome> {
  const { accessToken, provider: sourceProvider } = ctx.source;
  const wantsPublic = options.public === true;
  // A preview only reads; a public copy is its own scope, never implied by commit.
  requireScope(ctx, wantsPublic ? "pages:publish" : "pages:read");

  const payload = await getPage({ ...ctx, scopes: undefined }, fileId);
  if (!payload) throw new ServiceError("not_found", "Page not found");
  if (options.revisionId && payload.page.revisionId !== options.revisionId) {
    throw new ServiceError("conflict", "This doc changed since that revision.", { page: payload.page });
  }

  // Suggested edits are not content yet; publishing around them silently drops them (ADR 0006).
  if (wantsPublic && payload.pendingSuggestions && !options.allowSuggestions) {
    throw new ServiceError("suggestions_pending", `The Doc has ${payload.pendingSuggestions} pending suggested edit${payload.pendingSuggestions === 1 ? "" : "s"}. Accept or reject them in Google Docs, or publish with allowSuggestions.`, { page: payload.page });
  }

  // Sample pages have no site; signed-in pages render with their site's stored theme (#56).
  const renderContext = await renderContextFor(payload.sample ? null : ctx.actor.sub, fileId, ctx.siteId);
  const frozen = payload.sample ? { page: payload.page, stamp: "", warning: undefined } : await freezePageDataTables(ctx, payload.page);
  const page = frozen.page;
  // Refuse before rendering or uploading if another page in this site owns the same slug (#450).
  if (wantsPublic && accessToken && !payload.sample && (ctx.siteId ?? ctx.actor.sub) && (databaseConfigured() || memorySitePagesEnabled())) {
    const targetSiteId = ctx.siteId ?? (await siteForOwner(ctx.actor.sub!));
    const conflicting = await findPublishedPathConflict(targetSiteId, page.path, fileId, sourceProvider);
    if (conflicting) {
      const displayPath = page.path === "index" ? "/" : `/${page.path}`;
      const snapshot = databaseConfigured()
        ? await latestSnapshot(conflicting.fileId, undefined, conflicting.provider).catch(() => null)
        : null;
      const otherLabel = snapshot ? ` ("${pageTitle(snapshot.page)}")` : "";
      throw new ServiceError(
        "conflict",
        `Another page${otherLabel} in this site is already published at "${displayPath}". Change this page's slug in Page settings before publishing.`,
        { page },
      );
    }
  }
  const key = renderKey(page.revisionId, renderContext, frozen.stamp);
  // Same revision, theme, site config and path as the last public publish: nothing to render or upload (#67, #450).
  if (wantsPublic && accessToken && ctx.actor.sub && !payload.sample && sitePublishingEnabled()) {
    const siteId = ctx.siteId ?? (await siteForOwner(ctx.actor.sub));
    if (await isCurrentRender(siteId, fileId, key, sourceProvider, page.path)) {
      const path = page.path.replace(/^\/+/, "");
      const response: PublishResponse = { ok: true, sample: false, previewPath: `/published/${fileId}`, url: `https://${await publicSiteHostname(siteId)}/${path === "index" ? "" : path}`, unchanged: true };
      return { response, audit: { outcome: "ok", errorCode: "public:unchanged", siteId, resultRevisionId: page.revisionId, pagePath: page.path } };
    }
  }
  // Image renditions (#61 / #245): media store first, then the source document.
  const provider = accessToken && !payload.sample ? providerFor(ctx) : null;
  const imagePlan = await planImages(
    page,
    contentImageReader({
      ownerKey: ctx.actor.sub ? mediaOwnerKey(ctx.actor.sub) : "local",
      readSource: accessToken ? provider?.readMedia?.(accessToken, fileId) : undefined,
    }),
  );
  const { html, csp, assets, preloads, warnings } = renderPageHtml(page, "publish", renderContext, imagePlan.images);
  // An organization can refuse to publish a page that renders over a performance budget (#69).
  if (wantsPublic && !payload.sample && databaseConfigured() && (ctx.siteId ?? ctx.actor.sub)) {
    const policy = await readSitePolicy(ctx.siteId ?? (await siteForOwner(ctx.actor.sub!)));
    const over = policy.blockOnBudget ? budgetWarnings(warnings) : [];
    if (over.length > 0) throw new ServiceError("invalid", `Your organization blocks publishing over a performance budget: ${over.join("; ")}`);
  }
  const previewImages = await encodeMissing(imagePlan.planned, (image) => image.paths.every((path) => readPreviewAsset(path) !== null));
  // Preview assets stay in this instance's memory; public publishing uploads them with the page.
  savePreviewAssets([...assets, ...previewImages.assets]);
  await savePreview(fileId, html, csp, page.revisionId, payload.sample ? null : ctx.actor.sub);

  const response: PublishResponse = { ok: true, sample: payload.sample, previewPath: `/published/${fileId}`, ...(frozen.warning ? { warning: frozen.warning } : {}) };
  const audit = (outcome: PublishAudit["outcome"], errorCode: string | null, siteId: string | null = null): PublishOutcome => ({
    response,
    audit: {
      outcome,
      errorCode,
      siteId,
      resultRevisionId: page.revisionId,
      pagePath: wantsPublic ? page.path : null,
      ...(options.importId ? { importId: options.importId } : {}),
    },
  });

  if (!wantsPublic) return audit("ok", "preview");

  if (!accessToken) {
    response.warning = "Sign in with Google before publishing a public copy.";
    return audit("denied", "public:signed_out");
  }

  if (sitePublishingEnabled()) {
    // Each account publishes to its own site (#94), so no allow-list is needed.
    if (!ctx.actor.sub || payload.sample || !provider) {
      response.warning = "Sign in with Google before publishing a public copy.";
      return audit("denied", "public:no_account");
    }
    let release: () => Promise<void> = async () => undefined;
    try {
      const siteId = ctx.siteId ?? (await siteForOwner(ctx.actor.sub));
      release = await reservePublish(siteId, fileId, sourceProvider);
      const uploaded = await siteHasRenditions(siteId, imagePlan.planned.map((image) => image.hash));
      const siteImages = await encodeMissing(imagePlan.planned, (image) => uploaded.has(image.hash));
      const published = await publishToSite(siteId, page.path, { html, csp, preloads, assets: [...assets, ...siteImages.assets] });
      await recordSiteRenditions(published.siteId, siteImages.encoded);
      // Theme change previews sample these pages, and applying one republishes them (#66).
      await retireMovedPath(published.siteId, fileId, page.path, sourceProvider);
      await recordSitePage(published.siteId, { fileId, path: page.path, revisionId: page.revisionId, provider: sourceProvider });
      await recordRenderKey(published.siteId, fileId, key, sourceProvider);
      await snapshotPage(ctx, provider, page, "publish", { importId: options.importId });
      response.url = published.url;
      return audit("ok", "public", published.siteId);
    } catch (error) {
      await release();
      response.warning = error instanceof Error ? error.message : "Publishing failed";
      if (error instanceof PublishLimitError) return audit("denied", `public:${error.code}:${error.limit}`);
      return audit("error", "public:upload_failed");
    }
  }

  // Public publishing needs R2 and a publish domain; without them the preview is all there is (#94).
  response.warning = "Public publishing isn't set up on this instance. Your preview is ready.";
  return audit("denied", "public:not_configured");
}


/**
 * Takes a page off the public site: removes its file from the site's folder
 * and forgets that it was published. A page that was not live is fine.
 */
export async function unpublishPage(ctx: ServiceContext, fileId: string): Promise<{ ok: true; removed: boolean }> {
  requireScope(ctx, "pages:publish");
  if (!ctx.actor.sub || !sitePublishingEnabled()) throw new ServiceError("unsupported", "Public publishing isn't set up on this instance.");
  const siteId = ctx.siteId ?? (await siteForOwner(ctx.actor.sub));
  return { ok: true, removed: await unpublishFromSite(siteId, fileId, ctx.source.provider) };
}
