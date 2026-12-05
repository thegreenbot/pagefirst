import { themeFixtures } from "@/lib/theme/fixtures";
import { getBundledThemes } from "@/lib/theme/package";
import type { Page } from "@/lib/page/types";
import type { SeedSpec } from "./types";

/** Theme fixture pages, ids prefixed so default and editorial never collide. */
export function themeFixtureSeeds(): SeedSpec[] {
  const out: SeedSpec[] = [];
  for (const theme of getBundledThemes()) {
    const slug = theme.manifest.name.replace(/^@pagefirst\//, "").replace(/[^a-z0-9-]+/gi, "-");
    for (const fixture of themeFixtures(theme.manifest)) {
      const page: Page = {
        ...fixture.page,
        fileId: `${slug}-${fixture.name}`,
        path: `${slug}-${fixture.name}`,
        metadata: {
          ...fixture.page.metadata,
          title: `${fixture.page.metadata.title ?? fixture.name} (${slug})`,
        },
      };
      out.push({ page });
    }
  }
  return out;
}
