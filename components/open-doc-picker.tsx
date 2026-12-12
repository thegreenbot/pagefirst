"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type PickerConfig = { apiKey: string; appId: string; accessToken: string };
type PickerDoc = { id: string };
type PickerResponse = { action: string; docs?: PickerDoc[] };

export type PickerBuilderSetup = {
  setOAuthToken(token: string): unknown;
  setDeveloperKey(key: string): unknown;
  setAppId(id: string): unknown;
  setOrigin(origin: string): unknown;
  setCallback(callback: (response: PickerResponse) => void): unknown;
};

/**
 * Wires the Picker builder. `setOrigin(window.location.origin)` is what Google
 * recommends for a custom domain: localhost, a Vercel preview, and
 * https://app.pagefirst.io each send the origin of the page that opened the picker.
 */
export function configurePicker(
  builder: PickerBuilderSetup,
  config: PickerConfig,
  onResponse: (response: PickerResponse) => void,
): void {
  builder.setOAuthToken(config.accessToken);
  builder.setDeveloperKey(config.apiKey);
  builder.setAppId(config.appId);
  builder.setOrigin(window.location.origin);
  builder.setCallback(onResponse);
}

/** Shown in the page. Strips a browser API key or access token if one ever lands in the message. */
export function pickerErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Could not open the Google Picker.";
  return message.replace(/\bAIza[A-Za-z0-9_-]{20,}/g, "[redacted]").replace(/\bya29\.[A-Za-z0-9._-]+/g, "[redacted]");
}

// The slice of Google's Picker API used here; it has no published types.
type GooglePicker = {
  picker: {
    Action: { PICKED: string };
    ViewId: { DOCUMENTS: string };
    DocsView: new (viewId: string) => { setMode(mode: unknown): unknown };
    PickerBuilder: new () => PickerBuilderSetup & {
      addView(view: unknown): unknown;
      build(): { setVisible(visible: boolean): void };
    };
  };
};
declare global {
  interface Window {
    gapi?: { load(name: string, callback: () => void): void };
    google?: GooglePicker;
  }
}

let loading: Promise<void> | null = null;

function loadPicker(): Promise<void> {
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

/**
 * Opens an existing Google Doc through the Google Picker (#15). Picking a Doc
 * is what grants this app `drive.file` access to that one file.
 */
export function OpenDocPicker() {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "opening" | "error">("idle");
  const [message, setMessage] = useState("");

  async function open() {
    setState("opening");
    try {
      const response = await fetch("/api/google/picker", { cache: "no-store" });
      const config = (await response.json()) as PickerConfig & { error?: string };
      if (!response.ok) throw new Error(config.error ?? "Could not start the Google Picker.");
      await loadPicker();
      const { picker } = window.google!;
      const view = new picker.DocsView(picker.ViewId.DOCUMENTS);
      const built = new picker.PickerBuilder();
      built.addView(view);
      configurePicker(built, config, (result) => {
        if (result.action === picker.Action.PICKED && result.docs?.[0]) router.push(`/edit/${encodeURIComponent(result.docs[0].id)}`);
        if (result.action !== "loaded") setState("idle");
      });
      built.build().setVisible(true);
      setState("idle");
    } catch (error) {
      setMessage(pickerErrorMessage(error));
      setState("error");
    }
  }

  return (
    <div className="mt-8">
      <button type="button" onClick={open} disabled={state === "opening"} className="border border-ink px-4 py-2 text-sm text-ink disabled:opacity-60">
        {state === "opening" ? "Opening…" : "Open a Google Doc"}
      </button>
      {state === "error" ? (
        <p role="alert" className="mt-2 text-sm text-ink-soft">
          {message}
        </p>
      ) : null}
    </div>
  );
}
