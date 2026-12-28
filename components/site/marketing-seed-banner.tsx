"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type Status = {
  owner?: boolean;
  bound?: boolean;
  missing?: string[];
  error?: string;
};

/** One-time owner action: copy `/`, `/pricing` and `/docs` into Google Docs (#355). */
export function MarketingSeedBanner() {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void fetch("/api/admin/marketing-seed", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as Status;
        if (!live) return;
        if (!response.ok) setStatus({ owner: false });
        else setStatus(body);
      })
      .catch(() => live && setStatus({ owner: false }));
    return () => {
      live = false;
    };
  }, []);

  if (!status?.owner) return null;
  const missing = status.missing ?? [];
  if (missing.length === 0 && !message) return null;

  async function seed() {
    setBusy(true);
    setError("");
    setMessage("");
    const response = await fetch("/api/admin/marketing-seed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string; created?: { path: string }[] };
    setBusy(false);
    if (!response.ok) {
      setError(body.error ?? "Could not seed the marketing pages.");
      return;
    }
    setMessage("Seeded the marketing pages into Google Docs. You can edit them here and publish.");
    setStatus((current) => ({ ...current, missing: [] }));
    window.dispatchEvent(new Event("pagefirst:pages-changed"));
    router.refresh();
  }

  return (
    <div className="rounded-md border border-rule bg-paper-2 p-4">
      <h2 className="text-base font-medium text-ink">Seed pagefirst.io into Google Docs</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Live /, /pricing and /docs still come from the code seeds until they are copied into this site&apos;s Drive folder.
        /privacy and /terms stay on Next.js.
      </p>
      {missing.length > 0 && !status.bound ? (
        <p className="mt-3 text-sm text-ink">Choose a Google Drive folder for this site first, then run the seed.</p>
      ) : null}
      {missing.length > 0 && status.bound ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void seed()}
          className="mt-3 border border-rule bg-paper px-3 py-1.5 text-sm text-ink disabled:opacity-50"
        >
          {busy ? "Seeding…" : "Seed marketing pages"}
        </button>
      ) : null}
      {message ? <p role="status" className="mt-2 text-sm text-ink">{message}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-ink">{error}</p> : null}
    </div>
  );
}
