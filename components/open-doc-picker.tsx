"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { configureDocPicker, type PickerBuilderLike } from "@/lib/google/picker-builder";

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
  onPicked,
  className = "mt-8",
}: {
  label?: string;
  onPicked?: (fileId: string) => void;
  className?: string;
}) {
  const router = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const [message, setMessage] = useState("");

  async function open() {
    setState("opening");
    try {
      const config = await readPickerConfig();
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
          if (onPicked) onPicked(fileId);
          else router.push(`/edit/${encodeURIComponent(fileId)}?site=1`);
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
      <button ref={button} type="button" onClick={open} disabled={state === "opening"} className="border border-ink px-4 py-2 text-sm text-ink disabled:opacity-60">
        {state === "opening" ? "Opening…" : label}
      </button>
      {state === "error" ? (
        <p role="alert" className="mt-2 text-sm text-ink-soft">
          {message}
        </p>
      ) : null}
    </div>
  );
}
