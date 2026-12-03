import { resetMemoryPreviews } from "@/lib/site/theme-preview";
import { devMockDocs } from "./docs";
import { runWithoutDevPersistSave, wipeDevPersist } from "./persist";
import { resetMemoryThemes } from "./theme-memory";

/** Clears the mock Docs, the in-memory site theme and any theme-change previews (#263). Wipes `.pagefirst-dev` when persist is on (#268). */
export function resetDevMock(): void {
  runWithoutDevPersistSave(() => {
    // Drop the file first so ensureLoaded cannot revive it while clearing.
    wipeDevPersist();
    devMockDocs().reset();
    resetMemoryThemes();
    resetMemoryPreviews();
  });
}
