import type { SeedSpec } from "./types";
import { block, cell, image, page, prose, section } from "./helpers";

/** Columns with cols-, order-, and stack- tokens for layout eyeballing. */
export function columnsLayoutSeed(): SeedSpec {
  return {
    page: page("seed-columns-layout", "Columns layout tokens", [
      section([
        prose("h1", "Columns layout tokens"),
        prose("p", "Desktop widths, visual order, and phone stack order live in the block options."),
      ]),
      section([
        block(
          "columns",
          ["contained", "cols-70-30", "order-2-1", "stack-1-2"],
          [
            [
              cell(prose("h3", "Wide column"), prose("p", "This cell is 70% on desktop and second visually (order-2-1).")),
              cell(prose("h3", "Narrow column"), prose("p", "This cell is 30% and first visually."), image("seed-col-side", "Side photo")),
            ],
          ],
        ),
      ]),
      section([
        block(
          "columns",
          ["cols-40-40-20", "stack-3-2-1"],
          [
            [
              cell(prose("p", "First (40%)")),
              cell(prose("p", "Second (40%)")),
              cell(prose("p", "Third (20%) — stacks on top on a phone.")),
            ],
          ],
        ),
      ]),
    ]),
  };
}
