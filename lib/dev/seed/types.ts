import type { Page } from "@/lib/page/types";

/** One mock library page (#264). Extra flags run after the Doc is loaded. */
export type SeedSpec = {
  page: Page;
  /** Mark paragraph 0 (document order) as an unaccepted suggestion. */
  suggest?: boolean;
  /**
   * Snapshot a base revision, then apply an external edit so the page opens in
   * the "changed in Doc" drift state without Postgres.
   */
  drift?: boolean;
};
