export type MenuHorizontalPlacement =
  | { align: "right" }
  | { align: "left" }
  | { align: "offset"; left: number };

export const MENU_MARGIN = 8;

/**
 * Picks horizontal placement for a dropdown menu anchored to a relatively positioned trigger
 * so the menu stays within `[margin, viewportWidth - margin]`.
 * Prefers right-aligned (`right: 0`), falls back to left-aligned (`left: 0`), and clamps
 * with an explicit `left` offset relative to the trigger when neither flush edge fits.
 */
export function fitMenuHorizontally({
  triggerLeft,
  triggerRight,
  menuWidth,
  viewportWidth,
  margin = MENU_MARGIN,
}: {
  triggerLeft: number;
  triggerRight: number;
  menuWidth: number;
  viewportWidth: number;
  margin?: number;
}): MenuHorizontalPlacement {
  if (menuWidth <= 0 || viewportWidth <= 0) return { align: "right" };
  const pad = Math.min(margin, Math.max(0, (viewportWidth - menuWidth) / 2));
  if (triggerRight - menuWidth >= pad && triggerRight <= viewportWidth - pad) {
    return { align: "right" };
  }
  if (triggerLeft >= pad && triggerLeft + menuWidth <= viewportWidth - pad) {
    return { align: "left" };
  }
  const triggerCenter = triggerLeft + (triggerRight - triggerLeft) / 2;
  const preferredLeft = triggerCenter >= viewportWidth / 2 ? triggerRight - menuWidth : triggerLeft;
  const maxLeft = Math.max(pad, viewportWidth - pad - menuWidth);
  const clampedLeft = Math.min(Math.max(preferredLeft, pad), maxLeft);
  return { align: "offset", left: Math.round(clampedLeft - triggerLeft) };
}
