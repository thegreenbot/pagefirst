import type { InsertionSlot } from "@/lib/editor/insertion-slots";
import { nearestSlot } from "@/lib/editor/reorder";

/**
 * Hit-target sizes for the contextual `+` insertion button (#432).
 * The visible green mark stays smaller than the transparent button so the
 * canvas stays calm while the click/tap area meets desktop and touch sizes.
 *
 * Tailwind classes in `insertion-layer.tsx` must stay in lockstep with these
 * pixel values (`h-10`/`w-10` = 40, `h-11`/`w-11` = 44).
 */

/** Desktop / fine-pointer hit box. Comfortably clickable without pixel-hunting. */
export const INSERT_HIT_FINE = 40;

/** Touch / coarse-pointer hit box. WCAG 2.5.5 minimum. */
export const INSERT_HIT_COARSE = 44;

/** Visible green circle on a fine pointer. */
export const INSERT_MARK_FINE = 28;

/** Visible green circle on a coarse pointer. */
export const INSERT_MARK_COARSE = 32;

/**
 * Pointer distance that reveals the nearest `+`. Must cover half the coarse
 * hit box so the control does not flicker out as the pointer moves onto it.
 */
export const INSERT_REACH = 24;

/** Desktop flyout offset below the boundary, clearing the fine hit box. */
export const INSERT_MENU_OFFSET = 28;

const HORIZONTAL_TOLERANCE = 12;

function matchesX(slot: InsertionSlot, x: number | null): boolean {
  if (x === null) return true;
  return x >= slot.left - HORIZONTAL_TOLERANCE && x <= slot.right + HORIZONTAL_TOLERANCE;
}

/**
 * Choose which insertion `+` the pointer is next to. Once a slot is showing,
 * keep it while the pointer stays inside that hit box so a neighbour whose
 * larger target overlaps cannot steal the click (#432). When `x` is supplied,
 * side-by-side column slots only match while the pointer is horizontally over
 * that column.
 */
export function pickNearSlot(
  slots: readonly InsertionSlot[],
  y: number | null,
  currentKey: string | null,
  hit: number,
  reach = INSERT_REACH,
  x: number | null = null,
): string | null {
  if (y === null) return null;
  if (currentKey) {
    const current = slots.find((slot) => slot.key === currentKey);
    if (current && Math.abs(current.y - y) <= hit / 2 && matchesX(current, x)) return currentKey;
  }
  const eligible = x === null ? slots : slots.filter((slot) => matchesX(slot, x));
  const best = nearestSlot(eligible, y, reach);
  if (!best) return null;
  // When a cell slot and a section slot sit on the exact same boundary, prefer the narrower cell slot.
  if (!best.cell && x !== null) {
    const cellBest = nearestSlot(
      eligible.filter((slot) => Boolean(slot.cell)),
      y,
      reach,
    );
    if (cellBest && Math.abs(cellBest.y - y) <= Math.abs(best.y - y) + 2) return cellBest.key;
  }
  return best.key;
}
