import { resetMemoryPreviews } from "@/lib/site/theme-preview";
import { devMockDocs } from "./docs";
import { resetDevMedia } from "./media";
import { runWithoutDevPersistSave, wipeDevPersist } from "./persist";
import { seedMockLibrary } from "./seed";
import { resetMemoryThemes } from "./theme-memory";
import { DEV_MOCK_MARKETING_FOLDER_ID, DEV_MOCK_ROOT_FOLDER_ID, DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_FOLDER_ID, DEV_MOCK_STUDIO_SITE_ID } from "./identity";
import { resetMemorySitePages } from "@/lib/site/memory-pages";
import { resetMemoryRootFolders, writeRootFolder } from "@/lib/site/root-folder";
import { resetMemoryAssetFolders } from "@/lib/site/asset-folder-store";
import { resetMemoryDataTables } from "@/lib/site/data-table-store";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";

/** Clears the mock Docs, media, the in-memory site theme and any theme-change previews (#263, #265), then reloads the seed library (#264). Wipes `.pagefirst-dev` when persist is on (#268). */
export function resetDevMock(): void {
  runWithoutDevPersistSave(() => {
    // Drop the file first so ensureLoaded cannot revive it while clearing.
    wipeDevPersist();
    const mock = devMockDocs();
    mock.reset();
    seedMockLibrary(mock);
    resetDevMedia();
    resetMemoryThemes();
    resetMemoryRootFolders();
    resetMemoryAssetFolders();
    resetMemoryDataTables();
    void writeRootFolder(DEV_MOCK_SITE_ID, DEV_MOCK_ROOT_FOLDER_ID, "Personal site");
    void writeRootFolder(DEV_MOCK_STUDIO_SITE_ID, DEV_MOCK_STUDIO_FOLDER_ID, "Studio");
    void writeRootFolder(MARKETING_SITE_ID, DEV_MOCK_MARKETING_FOLDER_ID, "pagefirst.io");
    resetMemorySitePages();
    resetMemoryPreviews();
  });
}
