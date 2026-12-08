import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

const SENTENCE =
  "Pagefirst turns a Google Doc into a fast page, and this sentence stands in for the kind of paragraph a real author writes about their work. ";

/** A long article for scroll and typography checks. */
export function longTextSeed(): SeedSpec {
  const sections = [section([prose("h1", "Long text"), prose("p", SENTENCE.repeat(4))])];
  for (let part = 1; part <= 6; part++) {
    sections.push(
      section([
        prose("h2", `Part ${part}`),
        prose("p", SENTENCE.repeat(5)),
        prose("p", SENTENCE.repeat(4)),
        prose(part % 2 ? "ul" : "ol", undefined, {
          items: ["A first point to hold onto", "A second point to hold onto", "A third point to hold onto"],
        }),
      ]),
    );
  }
  return { page: page("seed-long-text", "Long text", sections) };
}
