import assert from "node:assert/strict";
import { test } from "node:test";
import { editorWantsPublicPublish, publishFeedback, unpublishFeedback } from "./publish-intent";

test("signed-in workspace Publish is public; sample and sandbox stay preview-only", () => {
  assert.equal(editorWantsPublicPublish({ sample: false, sandbox: false, signedIn: true }), true);
  assert.equal(editorWantsPublicPublish({ sample: true, sandbox: false, signedIn: false }), false);
  assert.equal(editorWantsPublicPublish({ sample: false, sandbox: true, signedIn: true }), false);
  assert.equal(editorWantsPublicPublish({ sample: false, sandbox: false, signedIn: false }), false);
});

test("publish feedback names the live URL and keeps preview-only distinct", () => {
  assert.deepEqual(publishFeedback({ wantsPublic: true, url: "https://pabc.sites.example/about" }), {
    status: "Published.",
    liveUrl: "https://pabc.sites.example/about",
  });
  assert.deepEqual(publishFeedback({ wantsPublic: false }), { status: "Preview saved.", liveUrl: null });
  assert.deepEqual(publishFeedback({ wantsPublic: true, warning: "Public publishing isn't set up on this instance. Your preview is ready." }), {
    status: "Public publishing isn't set up on this instance. Your preview is ready.",
    liveUrl: null,
  });
  assert.equal(unpublishFeedback(true), "Unpublished.");
  assert.equal(unpublishFeedback(false), "This page was not live.");
});
