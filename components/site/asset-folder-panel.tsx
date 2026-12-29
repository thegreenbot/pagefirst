"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { loadPicker, readPickerConfig } from "@/components/open-doc-picker";
import { configureDocPicker, configureFolderView, type FolderViewLike, type PickerBuilderLike } from "@/lib/google/picker-builder";

type Status = {
  ok?: boolean;
  created?: boolean;
  folderId?: string | null;
  folderName?: string | null;
  unboundRoot?: boolean;
  code?: string;
  message?: string;
  error?: string;
  picker?: string;
  mockFolders?: { id: string; name: string }[];
};

type GoogleFolderPicker = {
  picker: {
    Action: { PICKED: string };
    ViewId: { FOLDERS: string };
    DocsView: new (viewId: string) => FolderViewLike;
    PickerBuilder: new () => PickerBuilderLike;
  };
};

/** Site workspace panel for the managed Drive asset folder (#319). */
export function AssetFolderPanel({ siteId, canEdit }: { siteId: string; canEdit: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [mockFolders, setMockFolders] = useState<{ id: string; name: string }[] | null>(null);
  const titleId = useId();
  const grantButton = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as Status;
    setStatus(body);
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function prepare() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as Status;
      setStatus(body);
      if (!response.ok) setMessage(body.message ?? body.error ?? "Could not prepare the asset folder.");
    } finally {
      setBusy(false);
    }
  }

  async function grant(folderId: string) {
    const response = await fetch(`/api/site/asset-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    const body = (await response.json().catch(() => ({}))) as Status;
    setStatus(body);
    if (!response.ok) throw new Error(body.message ?? body.error ?? "Could not grant access to the asset folder.");
  }

  async function openGrantPicker() {
    setBusy(true);
    setMessage("");
    try {
      if (status?.picker === "mock") {
        setMockFolders(status.mockFolders ?? []);
        return;
      }
      if (status?.picker !== "google") throw new Error("The Google Picker is not configured.");
      const config = await readPickerConfig();
      await loadPicker();
      const google = window.google as unknown as GoogleFolderPicker;
      const view = configureFolderView(new google.picker.DocsView(google.picker.ViewId.FOLDERS));
      configureDocPicker(new google.picker.PickerBuilder(), {
        view,
        accessToken: config.accessToken,
        apiKey: config.apiKey,
        appId: config.appId,
        origin: window.location.origin,
        pickedAction: google.picker.Action.PICKED,
        onPicked: (folderId) => {
          void grant(folderId).catch((error: unknown) => {
            setMessage(error instanceof Error ? error.message : "Could not grant access to the asset folder.");
          });
        },
        onSettled: () => {
          setBusy(false);
          grantButton.current?.focus();
        },
      }).setVisible(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not open the folder picker.");
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <p className="text-sm text-ink-soft">Loading asset folder…</p>;

  const unbound = status.unboundRoot === true || status.code === "root_folder_unbound";
  const handoff = status.code === "picker_handoff_required";
  const ready = status.ok === true && Boolean(status.folderId);

  return (
    <section className="mt-4 rounded-md border border-rule p-4" aria-labelledby="asset-folder-heading">
      <h2 id="asset-folder-heading" className="text-base font-medium text-ink">Asset folder</h2>
      {unbound ? (
        <p className="mt-1 text-sm text-ink-soft">Bind this site&apos;s Google Drive root folder before creating the managed asset folder.</p>
      ) : ready ? (
        <p className="mt-1 text-sm text-ink">
          Managed folder: <span className="font-medium">{status.folderName ?? status.folderId}</span>
        </p>
      ) : handoff ? (
        <p className="mt-1 text-sm text-ink">This Google account needs a one-time Picker grant to open the site asset folder.</p>
      ) : (
        <p className="mt-1 text-sm text-ink-soft">Linked Sheets and future site assets live in a managed folder inside this site&apos;s Drive root. Pagefirst creates it the first time it is needed.</p>
      )}
      {status.code === "folder_trashed" ? (
        <p role="alert" className="mt-2 text-sm text-ink">The managed asset folder is in the Drive trash. Restore it in Google Drive, then try again.</p>
      ) : null}
      {status.code === "folder_moved" ? (
        <p role="alert" className="mt-2 text-sm text-ink">The managed asset folder is no longer inside this site&apos;s Drive root. Move it back, then try again.</p>
      ) : null}
      {canEdit && !unbound && !ready && !handoff ? (
        <div className="mt-3">
          <button type="button" onClick={() => void prepare()} disabled={busy} className="border border-ink bg-ink px-4 py-2 text-sm text-paper disabled:opacity-60">
            {busy ? "Preparing…" : "Prepare asset folder"}
          </button>
        </div>
      ) : null}
      {canEdit && handoff ? (
        <div className="mt-3">
          <button ref={grantButton} type="button" onClick={() => void openGrantPicker()} disabled={busy} className="border border-ink bg-ink px-4 py-2 text-sm text-paper disabled:opacity-60">
            Grant Drive access to the asset folder
          </button>
        </div>
      ) : null}
      {message ? <p role="alert" className="mt-2 text-sm text-ink-soft">{message}</p> : null}
      {mockFolders ? (
        <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4">
          <div className="w-full max-w-md rounded-md border border-rule bg-paper p-4 shadow-md">
            <h2 id={titleId} className="text-base font-medium text-ink">Choose the managed asset folder</h2>
            <ul className="mt-3 grid gap-1">
              {mockFolders.map((folder) => (
                <li key={folder.id}>
                  <button
                    type="button"
                    className="w-full rounded-sm px-3 py-2 text-left text-sm text-ink hover:bg-paper-2"
                    onClick={() => {
                      void grant(folder.id)
                        .then(() => setMockFolders(null))
                        .catch((error: unknown) => {
                          setMessage(error instanceof Error ? error.message : "Could not grant access to the asset folder.");
                          setMockFolders(null);
                        });
                    }}
                  >
                    {folder.name}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="mt-3 text-sm text-ink-soft underline underline-offset-2" onClick={() => setMockFolders(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
