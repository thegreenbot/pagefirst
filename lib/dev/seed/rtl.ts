import type { SeedSpec } from "./types";
import { page, prose, section } from "./helpers";

/** Arabic and Hebrew copy to eyeball RTL runs in the editor and themes. */
export function rtlSeed(): SeedSpec {
  return {
    page: page("seed-rtl", "RTL text", [
      section([
        prose("h1", "نص من اليمين إلى اليسار"),
        prose("p", "هذه فقرة عربية للتحقق من اتجاه النص في المحرر والمعاينة."),
        prose("p", "עברית לדוגמה: העורך צריך להציג את הכיוון נכון גם כאן."),
        prose("p", "Mixed: English with العربية and עברית in one paragraph."),
      ]),
    ]),
  };
}
