"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { editorHref } from "@/lib/site/ids";

/** Creates a page in this site, inside its bound Drive folder when one is set (#439). */
export function NewSitePageForm({ siteId }: { siteId: string }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const response = await fetch(`/api/site/pages?siteId=${encodeURIComponent(siteId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim() || "Untitled" }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string; page?: { fileId: string } };
    setBusy(false);
    if (!response.ok || !body.page) {
      setError(body.error ?? "Could not create the page.");
      return;
    }
    router.push(editorHref(body.page.fileId, siteId));
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col items-start gap-3 sm:flex-row sm:items-end">
      <label className="block w-full max-w-md">
        <span className="text-xs font-medium uppercase tracking-[0.14em] text-ink-soft">Title</span>
        <input
          name="title"
          type="text"
          value={title}
          placeholder="Page title"
          onChange={(event) => setTitle(event.target.value)}
          className="mt-2 w-full border border-rule bg-paper px-3 py-2 text-ink focus:border-ink focus:outline-none"
        />
      </label>
      <button type="submit" disabled={busy} className="shrink-0 whitespace-nowrap border border-ink bg-ink px-4 py-2 text-sm text-paper disabled:opacity-60">
        {busy ? "Creating…" : "New page"}
      </button>
      {error ? <p role="alert" className="text-sm text-ink-soft">{error}</p> : null}
    </form>
  );
}
