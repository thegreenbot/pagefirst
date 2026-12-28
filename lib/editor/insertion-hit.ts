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

/**
 * Choose which insertion `+` the pointer is next to. Once a slot is showing,
 * keep it while the pointer stays inside that hit box so a neighbour whose
 * larger target overlaps cannot steal the click (#432).
 */
export function pickNearSlot(
  slots: readonly InsertionSlot[],
  y: number | null,
  currentKey: string | null,
  hit: number,
  reach = INSERT_REACH,
): string | null {
  if (y === null) return null;
  if (currentKey) {
    const current = slots.find((slot) => slot.key === currentKey);
    if (current && Math.abs(current.y - y) <= hit / 2) return currentKey;
  }
  return nearestSlot(slots, y, reach)?.key ?? null;
}
