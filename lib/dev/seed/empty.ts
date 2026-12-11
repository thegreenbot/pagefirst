import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Nearly empty page: title only, blank body paragraph. */
export function emptySeed(): SeedSpec {
  return {
    page: page("seed-empty", "Empty page", [section([prose("h1", "Empty page"), prose("p", "")])]),
  };
}
