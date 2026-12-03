"use client";

import { useEffect, useState } from "react";
import type { DevThemeSeed, DevThemeSnapshot, DevThemeSummary } from "@/lib/dev/theme-types";
import type { ThemePackage } from "@/lib/theme/package";

const POLL_MS = 1000;

type ResponseBody = {
  revision: string;
  themes: DevThemeSummary[];
  activeKey: string | null;
  template: string;
  error: string | null;
  theme?: ThemePackage | null;
};

type Listener = (snapshot: DevThemeSnapshot) => void;

let live: DevThemeSnapshot | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let inflight = false;
const listeners = new Set<Listener>();

function emit(snapshot: DevThemeSnapshot) {
  live = snapshot;
  for (const listener of listeners) listener(snapshot);
}

function isSummary(value: unknown): value is DevThemeSummary {
  if (typeof value !== "object" || value === null) return false;
  const theme = value as DevThemeSummary;
  return typeof theme.key === "string" && typeof theme.name === "string" && Array.isArray(theme.templates);
}

function readResponse(value: unknown): ResponseBody | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.revision !== "string" || !Array.isArray(body.themes) || typeof body.template !== "string") return null;
  return {
    revision: body.revision,
    themes: body.themes.filter(isSummary),
    activeKey: typeof body.activeKey === "string" ? body.activeKey : null,
    template: body.template,
    error: typeof body.error === "string" ? body.error : null,
    ...(Object.hasOwn(body, "theme") ? { theme: (body.theme ?? null) as ThemePackage | null } : {}),
  };
}

function toSnapshot(body: ResponseBody, theme: ThemePackage | null): DevThemeSnapshot {
  return {
    revision: body.revision,
    themes: body.themes,
    activeKey: body.activeKey,
    template: body.template,
    error: body.error,
    theme,
  };
}

function needsPackage(themes: DevThemeSummary[], activeKey: string | null): boolean {
  return Boolean(themes.find((theme) => theme.key === activeKey)?.version);
}

async function refresh() {
  if (inflight) return;
  inflight = true;
  try {
    const response = await fetch("/api/dev/themes", { cache: "no-store" });
    if (!response.ok) return;
    const summary = readResponse(await response.json());
    if (!summary) return;
    const packaged = needsPackage(summary.themes, summary.activeKey);
    if (live && live.revision === summary.revision && (live.theme || !packaged)) return;
    if (!packaged) {
      emit(toSnapshot(summary, null));
      return;
    }
    const full = await fetch("/api/dev/themes?package=1", { cache: "no-store" });
    if (!full.ok) return;
    const loaded = readResponse(await full.json());
    if (!loaded || !Object.hasOwn(loaded, "theme")) return;
    emit(toSnapshot(loaded, loaded.theme ?? null));
  } catch {
    // The next poll retries. A failed read leaves the preview on the last theme.
  } finally {
    inflight = false;
  }
}

function ensure() {
  if (timer !== null) return;
  void refresh();
  timer = setInterval(() => void refresh(), POLL_MS);
}

function stop() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  if (live) listener(live);
  ensure();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

/** The server render. A poll that already moved to another revision is kept. */
export function seedDevTheme(snapshot: DevThemeSnapshot) {
  if (live && live.revision !== snapshot.revision) return;
  if (live?.theme && !snapshot.theme) return;
  emit(snapshot);
}

export async function selectDevTheme(name: string, template: string): Promise<void> {
  const response = await fetch("/api/dev/themes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, template }),
  });
  if (!response.ok) return;
  const body = readResponse(await response.json());
  if (!body || !Object.hasOwn(body, "theme")) return;
  emit(toSnapshot(body, body.theme ?? null));
}

function seedToSnapshot(seed: DevThemeSeed, theme: ThemePackage): DevThemeSnapshot {
  const { loaded, ...rest } = seed;
  return { ...rest, theme: loaded ? theme : null };
}

/** Disk theme for the open editor. Does nothing unless dev-mock mounted it. */
export function useDevThemeLive(enabled: boolean, seed: DevThemeSeed | null, fallbackTheme: ThemePackage): DevThemeSnapshot | null {
  const [state, setState] = useState<DevThemeSnapshot | null>(enabled && seed ? seedToSnapshot(seed, fallbackTheme) : null);
  useEffect(() => {
    if (!enabled || !seed) return;
    seedDevTheme(seedToSnapshot(seed, fallbackTheme));
    return subscribe(setState);
  }, [enabled, seed, fallbackTheme]);
  return enabled ? state : null;
}

/** Theme and template choices for the dev banner. Skips the paid-plan and registry flows. */
export function DevThemeSwitcher() {
  const [snapshot, setSnapshot] = useState<DevThemeSnapshot | null>(null);
  useEffect(() => subscribe(setSnapshot), []);
  if (!snapshot || snapshot.themes.length === 0) return null;
  const active = snapshot.themes.find((theme) => theme.key === snapshot.activeKey) ?? snapshot.themes[0]!;
  const template = active.templates.some((item) => item.name === snapshot.template) ? snapshot.template : active.templates[0]?.name ?? "page";
  return (
    <span className="ml-3 inline-flex flex-wrap items-center justify-center gap-3 align-middle">
      <label>
        Theme{" "}
        <select
          aria-label="Dev theme"
          className="border border-paper bg-ink px-1 text-paper"
          value={snapshot.activeKey ?? ""}
          onChange={(event) => {
            const next = snapshot.themes.find((theme) => theme.key === event.target.value);
            const keep = next?.templates.some((item) => item.name === snapshot.template) ? snapshot.template : next?.templates[0]?.name ?? "page";
            void selectDevTheme(event.target.value, keep);
          }}
        >
          {snapshot.themes.map((theme) => (
            <option key={theme.key} value={theme.key}>
              {theme.error ? `${theme.name} (error)` : theme.name}
            </option>
          ))}
        </select>
      </label>
      {active.templates.length > 0 ? (
        <label>
          Template{" "}
          <select
            aria-label="Dev template"
            className="border border-paper bg-ink px-1 text-paper"
            value={template}
            onChange={(event) => {
              if (snapshot.activeKey) void selectDevTheme(snapshot.activeKey, event.target.value);
            }}
          >
            {active.templates.map((item) => (
              <option key={item.name} value={item.name}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </span>
  );
}
