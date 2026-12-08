import assert from "node:assert/strict";
import test from "node:test";
import { normalizeHostname } from "@/lib/domains/hostname";
import { putHost } from "@/lib/publish/r2";
import { handleSiteRequest, type R2BucketLike } from "@/lib/publish/site-worker";
import { isReservedCustomerHost, reservedCustomHosts, reservedPublishLabels } from "./reserved-hosts";

test("app is reserved under the publish domain and not on other parents", () => {
  const env = { PUBLISH_DOMAIN: "pagefirst.io", APP_URL: "https://app.pagefirst.io" };
  assert.deepEqual(reservedPublishLabels(env), ["app"]);
  assert.equal(isReservedCustomerHost("app.pagefirst.io", env), true);
  assert.equal(isReservedCustomerHost("APP.Pagefirst.IO.", env), true);
  assert.equal(isReservedCustomerHost("p1a2b3c4d5.pagefirst.io", env), false);
  assert.equal(isReservedCustomerHost("app.customer.com", env), false);
  assert.equal(isReservedCustomerHost("www.pagefirst.io", env), false);
  const reserved = new Set(reservedCustomHosts(env));
  assert.equal(reserved.has("app.pagefirst.io"), true);
  assert.equal(reserved.has("notapp.pagefirst.io"), false);
  assert.equal(reserved.has("app.pagefirst.io.evil.test"), false);
  assert.equal(normalizeHostname("app.pagefirst.io", { publishDomain: "pagefirst.io", reserved: reservedCustomHosts(env) }).ok, false);
  assert.equal(normalizeHostname("www.customer.com", { publishDomain: "pagefirst.io", reserved: reservedCustomHosts(env) }).ok, true);
});

test("an app host that is itself a publish-domain label is reserved too", () => {
  const env = { PUBLISH_DOMAIN: "sites.example", APP_URL: "https://editor.sites.example", RESERVED_LABELS: "www" };
  assert.deepEqual(reservedPublishLabels(env).sort(), ["app", "editor", "www"]);
  assert.equal(isReservedCustomerHost("editor.sites.example", env), true);
  assert.equal(isReservedCustomerHost("www.sites.example", env), true);
});

test("putHost refuses to point the editor hostname at a customer site", async () => {
  const previous = process.env.PUBLISH_DOMAIN;
  process.env.PUBLISH_DOMAIN = "pagefirst.io";
  try {
    await assert.rejects(() => putHost("app.pagefirst.io", "site1"), /reserved/);
  } finally {
    if (previous === undefined) delete process.env.PUBLISH_DOMAIN;
    else process.env.PUBLISH_DOMAIN = previous;
  }
});

test("the site worker does not serve a reserved label even when a host record exists", async () => {
  let reads = 0;
  const bucket: R2BucketLike = {
    async get() {
      reads += 1;
      return null;
    },
  };
  const response = await handleSiteRequest(new Request("https://app.pagefirst.io/"), {
    SITES: bucket,
    PUBLISH_DOMAIN: "pagefirst.io",
  });
  assert.equal(response.status, 404);
  assert.equal(reads, 0);
  const customer = await handleSiteRequest(new Request("https://p1a2b3c4d5.pagefirst.io/"), {
    SITES: bucket,
    PUBLISH_DOMAIN: "pagefirst.io",
  });
  assert.equal(customer.status, 404);
  assert.equal(reads, 1, "a normal label still looks up its host record");
});
