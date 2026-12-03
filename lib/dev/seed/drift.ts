import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Externally edited after a snapshot so the editor shows "changed in Doc". */
export function driftSeed(): SeedSpec {
  return {
    drift: true,
    page: page("seed-drift", "Changed in Doc", [
      section([
        prose("h1", "Changed in Doc"),
        prose("p", "Someone edits this Doc outside Pagefirst after the base snapshot is taken."),
      ]),
    ]),
  };
}
