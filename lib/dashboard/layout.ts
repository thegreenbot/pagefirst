export const DASHBOARD_WIDGETS = {
  sites: { title: "Sites", defaultVisible: true },
  "recent-edits": { title: "Recent Edits", defaultVisible: true },
} as const;

export type WidgetId = keyof typeof DASHBOARD_WIDGETS;
type WidgetPosition = { id: WidgetId; visible: boolean };
export type DashboardLayout = { version: 1; widgets: WidgetPosition[] };

const widgetIds = Object.keys(DASHBOARD_WIDGETS) as WidgetId[];

export function defaultDashboardLayout(): DashboardLayout {
  return { version: 1, widgets: widgetIds.map((id) => ({ id, visible: DASHBOARD_WIDGETS[id].defaultVisible })) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && Object.hasOwn(DASHBOARD_WIDGETS, value);
}

export function parseDashboardLayout(value: unknown): DashboardLayout | null {
  if (!isRecord(value) || Object.keys(value).length !== 2 || value.version !== 1 || !Array.isArray(value.widgets) || value.widgets.length > widgetIds.length) {
    return null;
  }
  const widgets: WidgetPosition[] = [];
  const seen = new Set<WidgetId>();
  for (const widget of value.widgets) {
    if (!isRecord(widget) || Object.keys(widget).length !== 2 || !isWidgetId(widget.id) || typeof widget.visible !== "boolean" || seen.has(widget.id)) {
      return null;
    }
    widgets.push({ id: widget.id, visible: widget.visible });
    seen.add(widget.id);
  }
  return { version: 1, widgets };
}

/** Append new widgets at their defaults without overriding saved order or visibility. */
export function resolveDashboardLayout(value: unknown): DashboardLayout {
  const saved = parseDashboardLayout(value);
  const defaults = defaultDashboardLayout();
  if (!saved) return defaults;
  const savedIds = new Set(saved.widgets.map(({ id }) => id));
  return { version: 1, widgets: [...saved.widgets, ...defaults.widgets.filter(({ id }) => !savedIds.has(id))] };
}
