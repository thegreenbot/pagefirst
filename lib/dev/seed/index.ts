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
  for (const spec of seedSpecs()) {
    const id = mock.load(pageToDoc(spec.page), { id: spec.page.fileId });
    if (spec.suggest) mock.suggestLead(id);
    if (spec.drift) {
      mock.markSnapshot(id);
      mock.touchExternally(id);
    }
  }
}

export type { SeedSpec } from "./types";
export { pageToDoc } from "./to-doc";
