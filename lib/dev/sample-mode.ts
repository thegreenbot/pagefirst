import { googleConfigured } from "@/lib/google/config";
import { devMockForbiddenReason } from "./mode";

/** The legacy sample store is available only in explicitly enabled local dev/tests. */
export function sampleModeEnabled(): boolean {
  return process.env.PAGEFIRST_DEV_SAMPLE === "1"
    && (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test")
    && !devMockForbiddenReason()
    && !googleConfigured();
}
