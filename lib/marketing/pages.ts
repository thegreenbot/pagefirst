/**
 * Marketing site pages as Page First documents. These seed `/`, `/pricing` and
 * `/docs` into Google Docs (#355) and remain the fallback snapshot for a fresh
 * environment with no `site_pages` rows. `/privacy` and `/terms` stay Next.js.
 */

import { prose, section, page, block, cell } from "@/lib/dev/seed/helpers";
import type { Page } from "@/lib/page/types";
import { pricingRows, HOSTED_CONTACT } from "./pricing";
import type { MarketingPagePath } from "./site";

const REPO = "https://github.com/thegreenbot/pagefirst";

function homePage(): Page {
  const p = page("marketing-home", "Pagefirst", [
    section([
      prose("h1", "Edit a page, commit it to a Google Doc, and publish a static snapshot."),
      prose("p", "For teams who want a designed site, with the Doc as the source of truth."),
      prose("p", "Open the editor · Pricing · Docs", {
        marks: [
          { type: "link", start: 0, end: 15, href: "/library" },
          { type: "link", start: 18, end: 25, href: "/pricing" },
          { type: "link", start: 28, end: 32, href: "/docs" },
        ],
      }),
    ]),
    section([
      prose("h2", "How it works"),
      block("columns", ["cols-4"], [
        [
          cell(prose("h3", "01 Open"), prose("p", "Sign in with Google. Create a page, or open a Doc you already have with the Picker.")),
          cell(prose("h3", "02 Edit"), prose("p", "Change the preview in the browser. Words, images, and layout stay in the draft until you commit.")),
          cell(prose("h3", "03 Commit"), prose("p", "Commit writes the draft back to the Google Doc. The Doc stays the source of truth.")),
          cell(prose("h3", "04 Publish"), prose("p", "Publish uploads a static snapshot. The published site is served on its own hostname.")),
        ],
      ]),
    ]),
    section([
      prose("h2", "Who it is for"),
      prose(
        "p",
        "Teams that already write in Google Docs and want those pages published as a designed site. Pagefirst is not a general-purpose site builder. The author edits a preview, the Doc keeps the words, and publish stores a snapshot.",
      ),
    ]),
  ]);
  p.path = "index";
  return p;
}

function pricingPage(): Page {
  const rows = pricingRows();
  const featureLines = rows.flatMap((row) => [
    prose("h3", row.name),
    prose("p", `${row.blurb} Price: ${row.price}.`),
    prose(
      "p",
      row.features.length === 0
        ? "The editor, commit, and publish."
        : `Included: ${row.features.join(", ")}.`,
    ),
  ]);
  const contact = `A self-hosted instance does not use these gates. To talk about the hosted plans, contact ${HOSTED_CONTACT}.`;
  const contactStart = contact.indexOf(HOSTED_CONTACT);
  const p = page("marketing-pricing", "Pricing · Pagefirst", [
    section([
      prose("h1", "Pricing"),
      prose(
        "p",
        "The hosted service has four plans. Prices and publish limits are not set yet. Nothing on this page is a quote.",
      ),
      ...featureLines,
      prose("p", contact, {
        marks: [{ type: "link", start: contactStart, end: contactStart + HOSTED_CONTACT.length, href: `mailto:${HOSTED_CONTACT}` }],
      }),
    ]),
  ]);
  p.path = "pricing";
  return p;
}

function docsPage(): Page {
  const p = page("marketing-docs", "Docs · Pagefirst", [
    section([
      prose("h1", "Docs"),
      prose("p", "Pagefirst edits a page in the browser, commits that page to a Google Doc, and publishes a static snapshot."),
      prose("h2", "Getting started on the hosted service"),
      prose("ol", undefined, {
        items: [
          "Open the editor and sign in with Google.",
          "Create a page, or open an existing Doc with the Picker. Pagefirst only sees files it created or you picked.",
          "Edit the preview. Commit writes the Google Doc. Publish uploads a static snapshot to the site address.",
        ],
      }),
      prose("p", "Open the editor", { marks: [{ type: "link", start: 0, end: 15, href: "/library" }] }),
      prose("h2", "Edit, commit, publish"),
      prose(
        "p",
        "The preview is a draft. Commit sends the changes as a Docs batchUpdate, and the Doc remains the source of truth. Publish renders that revision and stores HTML, CSS, and images for the public site.",
      ),
      prose("h2", "More in the repository"),
      prose("ul", undefined, {
        items: [`README: ${REPO}/blob/main/README.md`, `MCP: ${REPO}/blob/main/docs/mcp.md`, `Self-hosting: ${REPO}/blob/main/README.md#self-hosting`],
      }),
      prose("p", "README · MCP", {
        marks: [
          { type: "link", start: 0, end: 6, href: `${REPO}/blob/main/README.md` },
          { type: "link", start: 9, end: 12, href: `${REPO}/blob/main/docs/mcp.md` },
        ],
      }),
    ]),
  ]);
  p.path = "docs";
  return p;
}

/** All marketing pages, in publish order. */
export function marketingPages(): Page[] {
  return [homePage(), pricingPage(), docsPage()];
}

export function marketingPageForPath(pathname: MarketingPagePath): Page {
  const path = pathname === "/" ? "index" : pathname.slice(1);
  const found = marketingPages().find((page) => page.path === path);
  if (!found) throw new Error(`No marketing page for ${pathname}`);
  return found;
}
