"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { OpenDocPicker } from "@/components/open-doc-picker";

const linkClass = "text-green underline underline-offset-2 hover:text-ink";
const buttonClass = "text-green underline underline-offset-2 hover:text-ink";

export function SiteCardActions({
  siteId,
  siteName,
  canEdit,
  showPicker,
  publishedUrl,
  settingsPath,
  settingsLabel,
  createPageAction,
}: {
  siteId: string;
  siteName: string;
  canEdit: boolean;
  showPicker: boolean;
  publishedUrl: string | null;
  settingsPath: string;
  settingsLabel: string;
  createPageAction: (formData: FormData) => Promise<void>;
}) {
  const titleId = useId();
  const [creating, setCreating] = useState(false);

  return (
    <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2 text-sm">
      {canEdit ? (
        creating ? (
          <form action={createPageAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="siteId" value={siteId} />
            <label className="block" htmlFor={titleId}>
              <span className="sr-only">Title for a new page in {siteName}</span>
              <input
                id={titleId}
                name="title"
                type="text"
                autoFocus
                placeholder="Page title"
                className="border border-rule bg-paper px-3 py-1.5 text-ink focus:border-ink focus:outline-none"
              />
            </label>
            <button type="submit" className="border border-ink bg-ink px-3 py-1.5 text-sm text-paper" aria-label={`Create page in ${siteName}`}>
              Create
            </button>
            <button type="button" className={buttonClass} onClick={() => setCreating(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <button type="button" className={buttonClass} aria-label={`New page in ${siteName}`} onClick={() => setCreating(true)}>
            New page
          </button>
        )
      ) : null}
      {canEdit && showPicker ? (
        <OpenDocPicker siteId={siteId} label="Open a Google Doc" ariaLabel={`Open a Google Doc in ${siteName}`} className="" />
      ) : null}
      <Link className={linkClass} href={`/sites/${encodeURIComponent(siteId)}/pages`} prefetch={false} aria-label={`All pages in ${siteName}`}>
        All pages
      </Link>
      {publishedUrl ? (
        <a className={linkClass} href={publishedUrl} aria-label={`Live site ${siteName}`}>
          Live site
        </a>
      ) : null}
      <Link className={linkClass} href={settingsPath} prefetch={false} aria-label={`${settingsLabel} for ${siteName}`}>
        {settingsLabel}
      </Link>
    </div>
  );
}
