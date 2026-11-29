export type Dock = "left" | "right";
export type ChipPosition = { side: Dock; y: number };

export const MARGIN = 8;

/** Reads a saved position, tolerating missing storage and junk values. */
export function parsePosition(raw: string | null): ChipPosition | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return null;
    const { side, y } = value as { side?: unknown; y?: unknown };
    if ((side !== "left" && side !== "right") || typeof y !== "number" || !Number.isFinite(y)) return null;
    return { side, y };
  } catch {
    return null;
  }
}

/** Keeps the chip inside the visible area: `bottom` is the lowest usable pixel (above any software keyboard). */
export function clampY(y: number, height: number, bottom: number): number {
  const max = Math.max(MARGIN, bottom - height - MARGIN);
  return Math.min(Math.max(y, MARGIN), max);
}

/** The side a chip released at `x` docks to. */
export function nearestSide(x: number, width: number): Dock {
  return x < width / 2 ? "left" : "right";
}
