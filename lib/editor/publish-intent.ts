/** The Pages tree listens for this so Draft / Changed / Published badges refresh without a reload. */
export const PAGES_CHANGED_EVENT = "pagefirst:pages-changed";

/** Signed-in workspace Publish goes to the live site. Sample and sandbox stay preview-only. */
export function editorWantsPublicPublish(input: { sample: boolean; sandbox: boolean; signedIn: boolean }): boolean {
  return input.signedIn && !input.sample && !input.sandbox;
}

export function publishFeedback(input: { wantsPublic: boolean; url?: string; warning?: string }): { status: string; liveUrl: string | null } {
  const liveUrl = typeof input.url === "string" && input.url.startsWith("https://") ? input.url : null;
  if (input.warning) return { status: input.warning, liveUrl };
  if (liveUrl) return { status: "Published.", liveUrl };
  if (!input.wantsPublic) return { status: "Preview saved.", liveUrl: null };
  return { status: "Published.", liveUrl: null };
}

export function unpublishFeedback(removed: boolean): string {
  return removed ? "Unpublished." : "This page was not live.";
}

export function notifyPagesChanged(): void {
  window.dispatchEvent(new Event(PAGES_CHANGED_EVENT));
}
