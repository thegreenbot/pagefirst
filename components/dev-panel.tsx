"use client";

import { useCallback, useEffect, useState } from "react";
import { DEV_HTTP_FAULTS, type DevHttpFault, type DevSimState, type MockBatchLogEntry } from "@/lib/dev/mock-docs";

type DocSummary = { id: string; title: string; revisionId: string; modifiedTime: string };

type PanelState = {
  sim: DevSimState;
  docs: DocSummary[];
  batches: MockBatchLogEntry[];
};

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

function asPanel(value: unknown): PanelState | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Partial<PanelState>;
  if (!body.sim || !Array.isArray(body.docs) || !Array.isArray(body.batches)) return null;
  return body as PanelState;
}

/** Interactive controls for forcing mock Google states (#267). Only mounted under `/dev` when mock is on. */
export function DevPanel() {
  const [state, setState] = useState<PanelState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileId, setFileId] = useState("");
  const [slowMs, setSlowMs] = useState("0");
  const [batchFailAfter, setBatchFailAfter] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = useCallback((next: PanelState) => {
    setState(next);
    setSlowMs(String(next.sim.slowMs));
    setBatchFailAfter(next.sim.batchFailAfter == null ? "" : String(next.sim.batchFailAfter));
    if (!fileId && next.docs[0]) setFileId(next.docs[0].id);
  }, [fileId]);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/dev/panel", { cache: "no-store" });
    const body = asPanel(await readJson(response));
    if (!response.ok || !body) {
      setError(response.status === 404 ? "Dev-mock is off." : "Could not load panel state.");
      return;
    }
    setError(null);
    apply(body);
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function post(url: string, body?: object): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await readJson(response);
      const panel = asPanel(json);
      if (!response.ok || !panel) {
        const message =
          json && typeof json === "object" && typeof (json as { error?: unknown }).error === "string"
            ? (json as { error: string }).error
            : `Request failed (${response.status})`;
        setError(message);
        return;
      }
      apply(panel);
    } finally {
      setBusy(false);
    }
  }

  async function setHttp(status: DevHttpFault | null) {
    await post("/api/dev/sim", { httpStatus: status });
  }

  async function applySlow() {
    const value = Number(slowMs);
    if (!Number.isFinite(value)) {
      setError("slowMs must be a number.");
      return;
    }
    await post("/api/dev/sim", { slowMs: value });
  }

  async function applyBatchFail() {
    if (batchFailAfter.trim() === "") {
      await post("/api/dev/sim", { batchFailAfter: null });
      return;
    }
    const value = Number(batchFailAfter);
    if (!Number.isInteger(value) || value < 0) {
      setError("batchFailAfter must be a non-negative integer or empty.");
      return;
    }
    await post("/api/dev/sim", { batchFailAfter: value });
  }

  const sim = state?.sim;
  const docs = state?.docs ?? [];
  const batches = state?.batches ?? [];

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-5 py-8">
      <header className="flex flex-col gap-2">
        <p className="text-sm text-ink-soft">
          Local mock only. These knobs force states that are hard to hit against real Google. Nothing here exists when{" "}
          <code className="text-ink">PAGEFIRST_DEV_MOCK</code> is off.
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <button type="button" className="underline underline-offset-2 disabled:opacity-50" disabled={busy} onClick={() => void refresh()}>
            Refresh
          </button>
          <button
            type="button"
            className="underline underline-offset-2 disabled:opacity-50"
            disabled={busy}
            onClick={() => void post("/api/dev/sim", { clear: true })}
          >
            Clear faults
          </button>
          <button
            type="button"
            className="underline underline-offset-2 disabled:opacity-50"
            disabled={busy}
            onClick={() => void post("/api/dev/reset?format=json")}
          >
            Reset mock state
          </button>
        </div>
        {error ? <p className="text-sm text-red-800">{error}</p> : null}
      </header>

      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">Armed faults</h2>
        <p className="text-sm text-ink-soft">
          HTTP {sim?.httpStatus ?? "off"} · slow {sim?.slowMs ?? 0}ms · mid-batch fail after{" "}
          {sim?.batchFailAfter == null ? "off" : sim.batchFailAfter}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="border border-rule px-3 py-1 text-sm disabled:opacity-50" disabled={busy} onClick={() => void setHttp(null)}>
            No HTTP fault
          </button>
          {DEV_HTTP_FAULTS.map((status) => (
            <button
              key={status}
              type="button"
              className={`border px-3 py-1 text-sm disabled:opacity-50 ${sim?.httpStatus === status ? "border-ink bg-ink text-paper" : "border-rule"}`}
              disabled={busy}
              onClick={() => void setHttp(status)}
            >
              {status}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Slow responses (ms)
            <input
              className="border border-rule bg-paper px-2 py-1"
              value={slowMs}
              onChange={(event) => setSlowMs(event.target.value)}
              inputMode="numeric"
            />
          </label>
          <button type="button" className="border border-rule px-3 py-1 text-sm disabled:opacity-50" disabled={busy} onClick={() => void applySlow()}>
            Set delay
          </button>
          <label className="flex flex-col gap-1 text-sm">
            Fail batchUpdate after N requests
            <input
              className="border border-rule bg-paper px-2 py-1"
              value={batchFailAfter}
              onChange={(event) => setBatchFailAfter(event.target.value)}
              placeholder="empty = off"
              inputMode="numeric"
            />
          </label>
          <button type="button" className="border border-rule px-3 py-1 text-sm disabled:opacity-50" disabled={busy} onClick={() => void applyBatchFail()}>
            Set mid-batch fail
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">Doc under the user</h2>
        <p className="text-sm text-ink-soft">
          Drift bumps the revision (next commit with a stale base conflicts). Suggestions mark the first paragraph as pending.
        </p>
        <label className="flex flex-col gap-1 text-sm">
          File
          <select className="border border-rule bg-paper px-2 py-1" value={fileId} onChange={(event) => setFileId(event.target.value)}>
            <option value="">Select a Doc…</option>
            {docs.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.title} ({doc.revisionId})
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="border border-rule px-3 py-1 text-sm disabled:opacity-50"
            disabled={busy || !fileId}
            onClick={() => void post("/api/dev/drift", { fileId })}
          >
            Simulate drift
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 text-sm disabled:opacity-50"
            disabled={busy || !fileId}
            onClick={() => void post("/api/dev/suggest", { fileId })}
          >
            Add pending suggestions
          </button>
        </div>
        {docs.length === 0 ? <p className="text-sm text-ink-soft">No Docs in memory yet. Create a page from the home screen first.</p> : null}
      </section>

      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">Recent batchUpdate bodies</h2>
        <p className="text-sm text-ink-soft">Newest last. Use this to see what a UI action would send to Google.</p>
        {batches.length === 0 ? (
          <p className="text-sm text-ink-soft">No batches yet.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {batches.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="border border-rule bg-paper-2/40 p-3 text-xs">
                <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-ink-soft">
                  <span>{entry.at}</span>
                  <span>{entry.fileId}</span>
                  {entry.failed ? <span>failed after {entry.applied ?? 0}</span> : <span>{entry.requests.length} request(s)</span>}
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap break-all text-ink">{JSON.stringify(entry.requests, null, 2)}</pre>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
