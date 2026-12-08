import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Opens with pending Doc suggestions on the lead paragraph. */
export function suggestionsSeed(): SeedSpec {
  return {
    suggest: true,
    page: page("seed-suggestions", "Pending suggestions", [
      section([
        prose("h1", "Pending suggestions"),
        prose("p", "This paragraph is marked as an unaccepted suggestion in the mock Doc."),
        prose("p", "The rest of the page is ordinary published text."),
      ]),
    ]),
  };
}
