import { DEV_MOCK_BLOG_FOLDER_ID, DEV_MOCK_MARKETING_FOLDER_ID, DEV_MOCK_ROOT_FOLDER_ID, DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_FOLDER_ID, DEV_MOCK_STUDIO_SITE_ID } from "@/lib/dev/identity";
import { devMockMemory } from "@/lib/dev/memory";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";
import { writeRootFolder } from "@/lib/site/root-folder";
import type { MockDocs } from "@/lib/dev/mock-docs";
import { marketingPages } from "@/lib/marketing/pages";
import { columnsLayoutSeed } from "./columns-layout";
import { driftSeed } from "./drift";
import { emptySeed } from "./empty";
import { imagesSeed } from "./images";
import { longTextSeed } from "./long-text";
import { manySectionsSeed } from "./many-sections";
import { marksAndLinksSeed } from "./marks-and-links";
import { rtlSeed } from "./rtl";
import { suggestionsSeed } from "./suggestions";
import { themeFixtureSeeds } from "./theme-fixtures";
import { pageToDoc } from "./to-doc";
import type { SeedSpec } from "./types";

/**
 * Mock page library for `npm run dev:mock` (#264). Theme fixtures plus hand-made
 * edge cases. Each case is its own file under `lib/dev/seed/`. The platform
 * marketing tenant pages are included so the first site is editable in-app.
 */

export function seedSpecs(): SeedSpec[] {
  const marketing: SeedSpec[] = marketingPages().map((page) => ({
    page: {
      ...page,
      metadata: {
        ...page.metadata,
        title: `${page.metadata.title ?? page.path} (marketing)`,
      },
    },
  }));
  return [
    ...marketing,
    ...themeFixtureSeeds(),
    columnsLayoutSeed(),
    imagesSeed(),
    longTextSeed(),
    emptySeed(),
    manySectionsSeed(),
    rtlSeed(),
    marksAndLinksSeed(),
    suggestionsSeed(),
    driftSeed(),
  ];
}

/** Loads every seed into the mock Docs store. Replaces a Doc with the same id. */
export function seedMockLibrary(mock: MockDocs): void {
  mock.putFolder({ id: DEV_MOCK_ROOT_FOLDER_ID, name: "Personal site" });
  mock.putFolder({ id: DEV_MOCK_BLOG_FOLDER_ID, name: "Blog", parent: DEV_MOCK_ROOT_FOLDER_ID });
  mock.putFolder({ id: DEV_MOCK_STUDIO_FOLDER_ID, name: "Studio" });
  mock.putFolder({ id: DEV_MOCK_MARKETING_FOLDER_ID, name: "pagefirst.io" });
  let index = 0;
  for (const spec of seedSpecs()) {
    const folder = spec.page.fileId.startsWith("marketing-")
      ? DEV_MOCK_MARKETING_FOLDER_ID
      : spec.page.fileId.includes("editorial")
        ? DEV_MOCK_STUDIO_FOLDER_ID
        : index % 5 === 0
          ? DEV_MOCK_BLOG_FOLDER_ID
          : DEV_MOCK_ROOT_FOLDER_ID;
    const id = mock.load(pageToDoc(spec.page), { id: spec.page.fileId, folders: [folder] });
    if (spec.suggest) mock.suggestLead(id);
    if (spec.drift) {
      mock.markSnapshot(id);
      mock.touchExternally(id);
    }
    index += 1;
  }
  if (devMockMemory()) {
    void writeRootFolder(DEV_MOCK_SITE_ID, DEV_MOCK_ROOT_FOLDER_ID, "Personal site");
    void writeRootFolder(DEV_MOCK_STUDIO_SITE_ID, DEV_MOCK_STUDIO_FOLDER_ID, "Studio");
    void writeRootFolder(MARKETING_SITE_ID, DEV_MOCK_MARKETING_FOLDER_ID, "pagefirst.io");
  }
}

export type { SeedSpec } from "./types";
export { pageToDoc } from "./to-doc";
