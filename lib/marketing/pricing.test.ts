import assert from "node:assert/strict";
import test from "node:test";
import { PLANS, planIncludes, type Feature } from "@/lib/tenant/plans";
import { pricingRows } from "./pricing";

test("pricing names the real plans and does not state a price or a numeric limit", () => {
  const rows = pricingRows();
  assert.deepEqual(rows.map((row) => row.id), [...PLANS]);
  for (const row of rows) {
    assert.equal(row.price, "To be announced");
    assert.equal(/\d/.test(row.price), false);
    assert.equal(/\d/.test(row.blurb), false);
    assert.equal(row.features.some((feature) => /\d/.test(feature)), false);
  }
  const pro = rows.find((row) => row.id === "pro");
  assert.ok(pro);
  assert.deepEqual(pro.features, ["Custom CSS", "Template overrides", "Custom domains", "Data tables"]);
  const free = rows.find((row) => row.id === "free");
  assert.deepEqual(free?.features, []);
  const enterprise = rows.find((row) => row.id === "enterprise");
  for (const feature of ["SCIM provisioning", "Domain lock", "Theme governance"] as const) {
    assert.ok(enterprise?.features.includes(feature));
  }
  assert.equal(planIncludes("free", "customDomains" as Feature), false);
});
