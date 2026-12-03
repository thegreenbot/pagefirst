import { resetMemoryPreviews } from "@/lib/site/theme-preview";
import { devMockDocs } from "./docs";
import { resetDevMedia } from "./media";
import { runWithoutDevPersistSave, wipeDevPersist } from "./persist";
import { resetMemoryThemes } from "./theme-memory";

/** Clears the mock Docs, media, the in-memory site theme and any theme-change previews (#263, #265). Wipes `.pagefirst-dev` when persist is on (#268). */
export function resetDevMock(): void {
  runWithoutDevPersistSave(() => {
    // Drop the file first so ensureLoaded cannot revive it while clearing.
    wipeDevPersist();
    devMockDocs().reset();
    resetDevMedia();
    resetMemoryThemes();
    resetMemoryPreviews();
  });
}
