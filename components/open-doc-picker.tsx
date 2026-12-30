"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { configureDocPicker, type PickerBuilderLike } from "@/lib/google/picker-builder";
import { editorHref } from "@/lib/site/ids";

type PickerConfig = { apiKey: string; appId: string; accessToken: string };

// The slice of Google's Picker API used here; it has no published types.
type GooglePicker = {
  picker: {
    Action: { PICKED: string };
    ViewId: { DOCUMENTS: string };
    DocsView: new (viewId: string) => { setMode(mode: unknown): unknown };
    PickerBuilder: new () => PickerBuilderLike;
  };
};
declare global {
  interface Window {
    gapi?: { load(name: string, callback: () => void): void };
    google?: GooglePicker;
  }
}

let loading: Promise<void> | null = null;

export function loadPicker(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onerror = () => {
      loading = null;
      reject(new Error("Could not load the Google Picker."));
    };
    script.onload = () => window.gapi!.load("picker", () => resolve());
    document.head.append(script);
  });
  return loading;
}

export async function readPickerConfig(): Promise<PickerConfig> {
  const response = await fetch("/api/google/picker", { cache: "no-store" });
  const config = (await response.json()) as PickerConfig & { error?: string };
  if (!response.ok) throw new Error(config.error ?? "Could not start the Google Picker.");
  return config;
}

/**
 * Opens an existing Google Doc through the Google Picker (#15). Picking a Doc
 * is what grants this app `drive.file` access to that one file.
 */
export function OpenDocPicker({
  label = "Open a Google Doc",
  ariaLabel,
  onPicked,
  className = "mt-8",
  siteId,
}: {
  label?: string;
  ariaLabel?: string;
  onPicked?: (fileId: string) => void;
  className?: string;
  siteId?: string;
}) {
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const [message, setMessage] = useState("");
  const [mockDocs, setMockDocs] = useState<{ fileId: string; title: string }[] | null>(null);

  function choose(fileId: string) {
    if (onPicked) onPicked(fileId);
    else router.push(editorHref(fileId, siteId));
  }

  async function open() {
    setState("opening");
    try {
      const pickerResponse = await fetch("/api/google/picker", { cache: "no-store" });
      if (pickerResponse.status === 503) {
        const library = await fetch("/api/pages", { cache: "no-store" });
        const body = (await library.json().catch(() => ({}))) as { pages?: { fileId: string; title: string }[]; error?: string };
        if (!library.ok) throw new Error(body.error ?? "Could not list Docs.");
        setMockDocs((body.pages ?? []).slice(0, 12));
        setState("idle");
        return;
      }
      const config = (await pickerResponse.json()) as PickerConfig & { error?: string };
      if (!pickerResponse.ok) throw new Error(config.error ?? "Could not start the Google Picker.");
      await loadPicker();
      const { picker } = window.google!;
      const view = new picker.DocsView(picker.ViewId.DOCUMENTS);
      configureDocPicker(new picker.PickerBuilder(), {
        view,
        accessToken: config.accessToken,
        apiKey: config.apiKey,
        appId: config.appId,
        origin: window.location.origin,
        pickedAction: picker.Action.PICKED,
        onPicked: (fileId) => {
          choose(fileId);
        },
        onSettled: () => {
          setState("idle");
          button.current?.focus();
        },
      }).setVisible(true);
      setState("idle");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not open the Google Picker.");
      setState("error");
    }
  }

  return (
    <div className={className}>
      <button
        ref={button}
        type="button"
        onClick={open}
        disabled={state === "opening"}
        aria-label={ariaLabel ?? label}
        className="border border-ink px-4 py-2 text-sm text-ink disabled:opacity-60"
      >
        {state === "opening" ? "Opening…" : label}
      </button>
      {state === "error" ? (
        <p role="alert" className="mt-2 text-sm text-ink-soft">
          {message}
        </p>
      ) : null}
      {mockDocs ? (
        <div role="dialog" aria-modal="true" aria-label={ariaLabel ?? label} className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4">
          <div className="w-full max-w-md rounded-md border border-rule bg-paper p-4 shadow-md">
            <h2 className="text-base font-medium text-ink">Open a Google Doc</h2>
            <p className="mt-1 text-sm text-ink-soft">Local mock Docs for this site.</p>
            <ul className="mt-3 grid max-h-72 gap-1 overflow-auto">
              {mockDocs.map((doc) => (
                <li key={doc.fileId}>
                  <button
                    type="button"
                    className="w-full rounded-sm px-3 py-2 text-left text-sm text-ink hover:bg-paper-2"
                    onClick={() => {
                      setMockDocs(null);
                      choose(doc.fileId);
                    }}
                  >
                    {doc.title}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="mt-3 text-sm text-ink-soft underline underline-offset-2" onClick={() => { setMockDocs(null); button.current?.focus(); }}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
