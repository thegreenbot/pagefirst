import type { SeedSpec } from "./types";
import { block, cell, image, page, prose, section } from "./helpers";

/** Standalone images plus a hero that carries one. */
export function imagesSeed(): SeedSpec {
  return {
    page: page("seed-images", "Images", [
      section([prose("h1", "Images"), prose("p", "Inline images and a hero block that references Drive file ids.")]),
      section([
        block("hero", [], [[cell(prose("p", "A lead with a photo."))], [cell(image("seed-hero", "Hero photo"))]]),
      ]),
      section([
        prose("h2", "In the flow"),
        image("seed-inline-a", "First inline photo"),
        prose("p", "Text between pictures."),
        image("seed-inline-b", "Second inline photo"),
      ]),
    ]),
  };
}
