import { resetMemoryPreviews } from "@/lib/site/theme-preview";
import { devMockDocs } from "./docs";
import { resetMemoryThemes } from "./theme-memory";

/** Clears the mock Docs, the in-memory site theme and any theme-change previews (#263). */
export function resetDevMock(): void {
  devMockDocs().reset();
  resetMemoryThemes();
  resetMemoryPreviews();
}
