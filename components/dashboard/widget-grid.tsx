"use client";

import { useId, useState, type ReactNode } from "react";
import { DASHBOARD_WIDGETS, defaultDashboardLayout, type DashboardLayout, type WidgetId } from "@/lib/dashboard/layout";

const control = "border border-rule bg-paper px-3 py-2 text-sm text-ink hover:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green disabled:opacity-50 aria-disabled:opacity-50";

export function WidgetGrid({ initialLayout, widgets }: {
  initialLayout: DashboardLayout;
  widgets: Record<WidgetId, ReactNode>;
}) {
  const controlsId = useId();
  const [savedLayout, setSavedLayout] = useState(initialLayout);
  const [layout, setLayout] = useState(initialLayout);
  const [customizing, setCustomizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState("");

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= layout.widgets.length) return;
    const widgets = [...layout.widgets];
    const widget = widgets[index]!;
    widgets.splice(index, 1);
    widgets.splice(target, 0, widget);
    setLayout({ ...layout, widgets });
    setAnnouncement(`${DASHBOARD_WIDGETS[widget.id].title} moved to position ${target + 1} of ${widgets.length}.`);
  }

  function setVisibility(id: WidgetId, visible: boolean) {
    setLayout({ ...layout, widgets: layout.widgets.map((widget) => widget.id === id ? { ...widget, visible } : widget) });
    setAnnouncement(`${DASHBOARD_WIDGETS[id].title} ${visible ? "shown" : "hidden"}.`);
  }

  async function save(next: DashboardLayout, successMessage: string) {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/dashboard/layout", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (response.status === 401) throw new Error("Sign in again to save your changes.");
      if (!response.ok) throw new Error("Could not save your dashboard. Try again.");
      setLayout(next);
      setSavedLayout(next);
      setAnnouncement(successMessage);
    } catch (error) {
      setError(error instanceof Error && error.message.startsWith("Sign in") ? error.message : "Could not save your dashboard. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function toggleCustomization() {
    if (customizing) {
      setLayout(savedLayout);
      setError("");
    }
    setCustomizing(!customizing);
  }

  const visible = layout.widgets.filter((widget) => widget.visible);

  return (
    <section aria-label="Dashboard widgets" className="mt-10">
      <div className="mb-4 flex justify-end">
        <button type="button" className={control} aria-expanded={customizing} aria-controls={controlsId} disabled={saving} onClick={toggleCustomization}>
          {customizing ? "Close customization" : "Customize dashboard"}
        </button>
      </div>
      <div id={controlsId} hidden={!customizing} className="mb-5 border border-rule bg-paper-2 p-4">
        <fieldset disabled={saving}>
          <legend className="font-medium text-ink">Widget order and visibility</legend>
          <ol className="mt-3 grid gap-2">
            {layout.widgets.map(({ id, visible }, index) => {
              const { title } = DASHBOARD_WIDGETS[id];
              return (
                <li key={id} className="flex flex-wrap items-center justify-between gap-2 border-b border-rule py-2">
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input type="checkbox" checked={visible} onChange={(event) => setVisibility(id, event.target.checked)} />
                    Show {title}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={control} aria-disabled={index === 0} aria-label={`Move ${title} up`} onClick={() => move(index, -1)}>Move up</button>
                    <button type="button" className={control} aria-disabled={index === layout.widgets.length - 1} aria-label={`Move ${title} down`} onClick={() => move(index, 1)}>Move down</button>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={`${control} border-ink bg-ink text-paper`} disabled={layout === savedLayout} onClick={() => void save(layout, "Dashboard changes saved.")}>Save changes</button>
            <button type="button" className={control} onClick={() => void save(defaultDashboardLayout(), "Default dashboard restored.")}>Reset to default</button>
          </div>
        </fieldset>
        {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
      </div>
      <p role="status" className="sr-only">{saving ? "Saving dashboard…" : announcement}</p>
      {visible.length ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {visible.map(({ id }) => (
            <section key={id} className="min-w-0 border border-rule p-5" aria-labelledby={`${controlsId}-${id}`}>
              <h2 id={`${controlsId}-${id}`} className="font-serif text-2xl text-ink">{DASHBOARD_WIDGETS[id].title}</h2>
              {widgets[id]}
            </section>
          ))}
        </div>
      ) : <p className="border border-rule p-5 text-sm text-ink-soft">All widgets are hidden. Use Customize dashboard to show them again.</p>}
    </section>
  );
}
