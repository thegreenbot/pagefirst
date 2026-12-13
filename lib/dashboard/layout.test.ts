import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { defaultDashboardLayout, parseDashboardLayout, resolveDashboardLayout } from "./layout";

describe("dashboard layout", () => {
  test("defaults show every widget in registry order", () => {
    assert.deepEqual(defaultDashboardLayout(), {
      version: 1,
      widgets: [{ id: "sites", visible: true }, { id: "recent-edits", visible: true }],
    });
  });

  test("an unset or invalid saved layout falls back to the defaults", () => {
    assert.deepEqual(resolveDashboardLayout(null), defaultDashboardLayout());
    assert.deepEqual(resolveDashboardLayout({ version: 2, widgets: [] }), defaultDashboardLayout());
    assert.deepEqual(resolveDashboardLayout("junk"), defaultDashboardLayout());
  });

  test("saved order and visibility win, and widgets added later are appended at their defaults", () => {
    const saved = { version: 1, widgets: [{ id: "recent-edits", visible: false }] };
    assert.deepEqual(resolveDashboardLayout(saved).widgets, [{ id: "recent-edits", visible: false }, { id: "sites", visible: true }]);
  });

  test("validation rejects unknown widgets, duplicates, extra keys and non-boolean visibility", () => {
    const ok = { id: "sites", visible: true };
    assert.ok(parseDashboardLayout({ version: 1, widgets: [ok] }));
    assert.equal(parseDashboardLayout({ version: 1, widgets: [{ id: "evil", visible: true }] }), null);
    assert.equal(parseDashboardLayout({ version: 1, widgets: [ok, ok] }), null);
    assert.equal(parseDashboardLayout({ version: 1, widgets: [{ ...ok, extra: 1 }] }), null);
    assert.equal(parseDashboardLayout({ version: 1, widgets: [{ id: "sites", visible: "yes" }] }), null);
    assert.equal(parseDashboardLayout({ version: 1, widgets: [], extra: true }), null);
    assert.equal(parseDashboardLayout({ version: 1, widgets: [{ id: "__proto__", visible: true }] }), null);
    assert.equal(parseDashboardLayout([]), null);
  });
});
