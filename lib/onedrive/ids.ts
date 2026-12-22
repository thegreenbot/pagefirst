import { createHash } from "node:crypto";

export const ONEDRIVE_PROVIDER = "microsoft" as const;

const MAX_ONEDRIVE_ID_LENGTH = 200;
/**
 * Accepts Work/School Graph IDs and Personal OneDrive IDs containing `!`
 * (e.g. `ABC123!456`, `fixture!012345`), while rejecting path separators,
 * whitespace, and control characters.
 */
const ONEDRIVE_ID_PATTERN = /^[A-Za-z0-9!._-]{1,200}$/;

function isValidOneDriveId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_ONEDRIVE_ID_LENGTH) return false;
  if (value === "." || value.includes("..")) return false;
  return ONEDRIVE_ID_PATTERN.test(value);
}

export function isOneDriveItemId(value: unknown): value is string {
  return isValidOneDriveId(value);
}

export function isOneDriveFolderId(value: unknown): value is string {
  return isValidOneDriveId(value);
}

/**
 * Deterministic safe media ID for an embedded OOXML media part.
 * Strictly matches `isMediaId` and `MEDIA_PATH` (`/^[A-Za-z0-9_-]{1,200}$/`).
 */
export function toSafeMediaId(driveItemId: string, relTarget: string): string {
  const digest = createHash("sha256")
    .update(`${driveItemId}\0${relTarget}`)
    .digest("hex")
    .slice(0, 24);
  return `od_${digest}`;
}
