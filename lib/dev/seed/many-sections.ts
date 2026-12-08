import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Many section breaks to stress the section list and reorder UI. */
export function manySectionsSeed(): SeedSpec {
  const sections = [section([prose("h1", "Many sections"), prose("p", "Twelve sections follow the lead.")])];
  for (let i = 1; i <= 12; i++) {
    sections.push(
      section(
        [prose("h2", `Section ${i}`), prose("p", `Body copy for section ${i}, short enough to scan in the editor.`)],
        i % 3 === 0 ? ["highlight"] : i % 3 === 1 ? ["dark"] : [],
      ),
    );
  }
  return { page: page("seed-many-sections", "Many sections", sections) };
}
