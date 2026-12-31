/**
 * Pure helpers for distinguishing atomic components (Prose) from wrapping
 * organisms (Blocks) in the editor's hover hints and selection bar.
 *
 * No DOM or Node imports: runs in the browser and in unit tests.
 */
import type { Box } from "@/lib/editor/insertion-slots";
import { nodeLabel } from "@/lib/editor/reorder";
import type { Page } from "@/lib/page/types";

export type ComponentRole = "atom" | "organism";

export type ComponentNode = {
  id: string;
  label: string;
  role: ComponentRole;
  blockName?: string;
};

export type ComponentHierarchy = {
  /** The directly hovered or selected component (atom or organism). */
  target: ComponentNode;
  /** The wrapping organism when `target` is an atom inside a container block, else null. */
  organism: ComponentNode | null;
};

/**
 * Resolves a `data-pf-id` to the component it represents and its wrapping
 * organism (if it is an atomic component inside a Block cell). Sections and
 * unknown ids return null so page wrappers never clutter the canvas.
 */
export function resolveComponentHierarchy(page: Page, id: string | null): ComponentHierarchy | null {
  if (!id) return null;
  for (const section of page.sections) {
    for (const child of section.children) {
      if (child.id === id) {
        if (child.kind === "block") {
          return {
            target: { id: child.id, label: nodeLabel(child), role: "organism", blockName: child.name },
            organism: null,
          };
        }
        return {
          target: { id: child.id, label: nodeLabel(child), role: "atom" },
          organism: null,
        };
      }
      if (child.kind !== "block") continue;
      for (const row of child.rows) {
        for (const cell of row) {
          const prose = cell.children.find((node) => node.id === id);
          if (prose) {
            return {
              target: { id: prose.id, label: nodeLabel(prose), role: "atom" },
              organism: { id: child.id, label: nodeLabel(child), role: "organism", blockName: child.name },
            };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Decides which element gets the primary hover outline and which (if any) gets
 * the softer wrapping-organism outline in the preview frame.
 */
export function highlightIdsFor(
  hierarchy: ComponentHierarchy | null,
  previewId: string | null,
): { primaryId: string | null; containerId: string | null } {
  if (!hierarchy) return { primaryId: null, containerId: null };
  if (previewId && hierarchy.organism && previewId === hierarchy.organism.id) {
    return { primaryId: hierarchy.organism.id, containerId: null };
  }
  if (previewId && previewId === hierarchy.target.id) {
    return { primaryId: hierarchy.target.id, containerId: hierarchy.organism?.id ?? null };
  }
  return {
    primaryId: hierarchy.target.id,
    containerId: hierarchy.organism?.id ?? null,
  };
}

export type PillPlacement = {
  top: number;
  left: number;
  placement: "above" | "below";
};

/**
 * Anchors a compact hint pill above a component box, flipping below when near
 * the top edge or when another control (such as ImageControls) owns the top.
 */
export function hintPillPosition(
  rect: Box,
  options?: { height?: number; gap?: number; minTop?: number; preferBelow?: boolean },
): PillPlacement {
  const height = options?.height ?? 28;
  const gap = options?.gap ?? 4;
  const minTop = options?.minTop ?? 4;
  const aboveTop = rect.top - height - gap;
  const below = Boolean(options?.preferBelow) || aboveTop < minTop;
  return {
    top: below ? rect.bottom + gap : aboveTop,
    left: Math.max(4, rect.left),
    placement: below ? "below" : "above",
  };
}

/** True when two pill boxes are close enough to visually collide. */
export function pillsCollide(
  a: { top: number; left: number; width?: number; height?: number },
  b: { top: number; left: number; width?: number; height?: number },
): boolean {
  const aw = a.width ?? 160;
  const ah = a.height ?? 30;
  const bw = b.width ?? 160;
  const bh = b.height ?? 30;
  return a.left < b.left + bw && a.left + aw > b.left && a.top < b.top + bh && a.top + ah > b.top;
}

/** Subtle glyph for container organisms so they read differently from atoms. */
export function organismGlyph(blockName?: string): string {
  switch (blockName) {
    case "columns":
      return "◫";
    case "cards":
      return "☰";
    case "hero":
      return "▭";
    case "data-table":
      return "▦";
    default:
      return "▢";
  }
}
