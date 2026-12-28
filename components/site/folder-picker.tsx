"use client";

import { useEffect, useId, useRef, useState } from "react";
import { loadPicker, readPickerConfig } from "@/components/open-doc-picker";
import { configureDocPicker, configureFolderView, type FolderViewLike, type PickerBuilderLike } from "@/lib/google/picker-builder";

type MockFolder = { id: string; name: string };

type FolderPickerProps = {
  siteId: string;
  label: string;
  onBound: () => void;
  primary?: boolean;
};

type GoogleFolderPicker = {
  picker: {
    Action: { PICKED: string };
    ViewId: { FOLDERS: string };
    DocsView: new (viewId: string) => FolderViewLike;
    PickerBuilder: new () => PickerBuilderLike;
  };
};

/**
 * Picks an existing Google Drive folder for a site (#439). Production uses
 * Google Picker in folder mode; `dev:mock` lists the mock folders instead.
 */
export function FolderPicker({ siteId, label, onBound, primary = false }: FolderPickerProps) {
  const button = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const [message, setMessage] = useState("");
  const [mockFolders, setMockFolders] = useState<MockFolder[] | null>(null);

  async function bind(folderId: string) {
    const response = await fetch(`/api/site/root-folder?siteId=${encodeURIComponent(siteId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(body.error ?? "Could not save that folder.");
    onBound();
  }

  async function open() {
    setState("opening");
    setMessage("");
    try {
      const meta = await fetch(`/api/site/root-folder?siteId=${encodeURIComponent(siteId)}`, { cache: "no-store" });
      const info = (await meta.json()) as { picker?: string; mockFolders?: MockFolder[]; error?: string };
      if (!meta.ok) throw new Error(info.error ?? "Could not start the folder picker.");
      if (info.picker === "mock") {
        setMockFolders(info.mockFolders ?? []);
        setState("idle");
        return;
      }
      if (info.picker !== "google") throw new Error("The Google Picker is not configured.");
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
          void bind(folderId).catch((error: unknown) => {
            setMessage(error instanceof Error ? error.message : "Could not save that folder.");
            setState("error");
          });
        },
        onSettled: () => {
          setState("idle");
          button.current?.focus();
        },
      }).setVisible(true);
      setState("idle");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not open the folder picker.");
      setState("error");
    }
  }

  useEffect(() => {
    if (!mockFolders) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMockFolders(null);
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mockFolders]);

  const buttonClass = primary
    ? "border border-ink bg-ink px-4 py-2 text-sm text-paper disabled:opacity-60"
    : "border border-ink px-4 py-2 text-sm text-ink disabled:opacity-60";

  return (
    <div>
      <button ref={button} type="button" onClick={() => void open()} disabled={state === "opening"} className={buttonClass}>
        {state === "opening" ? "Opening…" : label}
      </button>
      {state === "error" ? (
        <p role="alert" className="mt-2 text-sm text-ink-soft">
          {message}
        </p>
      ) : null}
      {mockFolders ? (
        <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4">
          <div className="w-full max-w-md rounded-md border border-rule bg-paper p-4 shadow-md">
            <h2 id={titleId} className="text-base font-medium text-ink">Choose a Google Drive folder</h2>
            <p className="mt-1 text-sm text-ink-soft">Local mock folders for this site.</p>
            <ul className="mt-3 grid gap-1">
              {mockFolders.map((folder) => (
                <li key={folder.id}>
                  <button
                    type="button"
                    className="w-full rounded-sm px-3 py-2 text-left text-sm text-ink hover:bg-paper-2"
                    onClick={() => {
                      void bind(folder.id)
                        .then(() => {
                          setMockFolders(null);
                          button.current?.focus();
                        })
                        .catch((error: unknown) => {
                          setMessage(error instanceof Error ? error.message : "Could not save that folder.");
                          setState("error");
                          setMockFolders(null);
                        });
                    }}
                  >
                    {folder.name}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="mt-3 text-sm text-ink-soft underline underline-offset-2"
              onClick={() => {
                setMockFolders(null);
                button.current?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
