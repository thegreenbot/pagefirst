import { redirect } from "next/navigation";
import { WorkspaceHeader } from "@/components/workspace-header";
import { HomeDashboard } from "@/components/home-dashboard";
import { HomeLanding } from "@/components/home-landing";
import { OpenDocPicker } from "@/components/open-doc-picker";
import { auditAction } from "@/lib/audit-request";
import { dashboardSite, dashboardStorageKey } from "@/lib/dashboard";
import { pickerConfig } from "@/lib/google/config";
import { editorHomeHref } from "@/lib/http/request-surface";
import type { Library } from "@/lib/page/types";
import { createPage, isSampleContext, listPages } from "@/lib/service";
import { sessionContext } from "@/lib/store";

async function createPageAction(sample: boolean, formData: FormData) {
  "use server";
  const context = await sessionContext();
  if (isSampleContext(context) !== sample) redirect(await editorHomeHref());
  const value = formData.get("title");
  const title = (typeof value === "string" ? value.trim() : "") || "Untitled";
  const created = await createPage(context, title);
  await auditAction({ event: "page.create", outcome: "ok", fileId: created.page.fileId, resultRevisionId: created.page.revisionId });
  redirect(`/edit/${created.page.fileId}?site=1`);
}

export async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[]; demo?: string }>;
}) {
  const [query, context, homeHref] = await Promise.all([searchParams, sessionContext(), editorHomeHref()]);
  const sample = isSampleContext(context);
  if (sample && query.demo !== "1") {
    const google = Array.isArray(query.google) ? query.google[0] : query.google;
    return <HomeLanding google={google} homeHref={homeHref} />;
  }

  const [libraryResult, siteResult] = await Promise.allSettled([
    listPages(context),
    sample ? null : dashboardSite(context.actor.sub),
  ]);
  const library: Library | undefined = libraryResult.status === "fulfilled" ? libraryResult.value : undefined;
  const site = siteResult.status === "fulfilled" ? siteResult.value : null;

  return (
    <>
      <WorkspaceHeader homeHref={homeHref} mode={sample ? "sample" : "dashboard"} />
      <HomeDashboard
        pages={library?.pages ?? []}
        site={site}
        sample={sample}
        storageKey={dashboardStorageKey(sample, context.actor.sub)}
        loadError={libraryResult.status === "rejected" ? "Could not load your pages. Refresh to try again." : null}
        siteError={siteResult.status === "rejected"}
        createPage={createPageAction.bind(null, sample)}
        picker={!sample && pickerConfig() ? <OpenDocPicker /> : null}
      />
    </>
  );
}
