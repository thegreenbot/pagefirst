import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Bold, italic and link marks on a paragraph. */
export function marksAndLinksSeed(): SeedSpec {
  const text = "Bold, italic, and a link in one sentence.";
  return {
    page: page("seed-marks-and-links", "Inline marks and links", [
      section([
        prose("h1", "Inline marks and links"),
        prose("p", text, {
          marks: [
            { type: "bold", start: 0, end: 4 },
            { type: "italic", start: 6, end: 12 },
            { type: "link", start: 19, end: 23, href: "https://pagefirst.example/docs" },
          ],
        }),
        prose("p", "A second paragraph with no marks, for contrast."),
      ]),
    ]),
  };
}
