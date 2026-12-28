/**
 * Column layout for the Columns block (#229), kept in the block's options so it
 * lives in the Doc's block label and needs no new storage:
 *
 *   cols-60-40   desktop widths in percent, summing to 100
 *   order-2-1    desktop visual order (which cell sits in each slot)
 *   stack-2-1    order when the columns stack on a phone
 *
 * Every token is optional; a block without them keeps its source order and
 * equal widths, so existing pages render as before.
 */

export const MIN_WIDTH = 15;
/** The width at which the theme's columns go side by side. */
export const STACK_BREAKPOINT = "48rem";

export type ColumnLayout = { widths: number[]; order: number[]; stack: number[] };

const TOKEN = /^(cols|order|stack)-(\d{1,3}(?:-\d{1,3})+)$/;

export function equalWidths(count: number): number[] {
  const base = Math.floor(100 / count);
  const widths = new Array<number>(count).fill(base);
  widths[0] = 100 - base * (count - 1);
  return widths;
}

export function identity(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i + 1);
}

function numbers(token: string): number[] {
  return token.split("-").slice(1).map(Number);
}

function isPermutation(values: number[], count: number): boolean {
  return values.length === count && [...values].sort((a, b) => a - b).every((v, i) => v === i + 1);
}

function validWidths(values: number[], count: number): boolean {
  return values.length === count && values.every((v) => v >= MIN_WIDTH && v <= 100 - MIN_WIDTH * (count - 1)) && values.reduce((a, b) => a + b, 0) === 100;
}

/** Whether an option is one of the layout tokens, valid or not. */
export function isLayoutToken(option: string): boolean {
  return TOKEN.test(option);
}

/** The layout tokens among `options` that apply to a block with this many cells in one row. */
export function appliedTokens(options: readonly string[], cellCount: number, rowCount: number): string[] {
  if (rowCount !== 1 || cellCount < 2) return [];
  return options.filter((option) => {
    const match = TOKEN.exec(option);
    if (!match) return false;
    const values = numbers(option);
    return match[1] === "cols" ? validWidths(values, cellCount) : isPermutation(values, cellCount);
  });
}

/** Reads the layout tokens out of a block's options. `rest` is every other option, in order. */
export function readLayout(options: readonly string[], count: number): { layout: ColumnLayout; rest: string[] } {
  const layout: ColumnLayout = { widths: equalWidths(count), order: identity(count), stack: identity(count) };
  const rest: string[] = [];
  for (const option of options) {
    const match = TOKEN.exec(option);
    if (!match) {
      rest.push(option);
      continue;
    }
    const values = numbers(option);
    if (match[1] === "cols" && validWidths(values, count)) layout.widths = values;
    else if (match[1] === "order" && isPermutation(values, count)) layout.order = values;
    else if (match[1] === "stack" && isPermutation(values, count)) layout.stack = values;
  }
  return { layout, rest };
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The options for a block: `rest` plus a token for each part of the layout that is not the default. */
export function writeLayout(rest: readonly string[], layout: ColumnLayout): string[] {
  const count = layout.widths.length;
  const out = [...rest];
  if (!same(layout.widths, equalWidths(count))) out.push(`cols-${layout.widths.join("-")}`);
  if (!same(layout.order, identity(count))) out.push(`order-${layout.order.join("-")}`);
  if (!same(layout.stack, identity(count))) out.push(`stack-${layout.stack.join("-")}`);
  return out;
}

/** Common ratios a divider snaps to when dragged near them. */
const SNAPS = [25, 30, 33, 40, 50, 60, 67, 70, 75];

/**
 * Moves the divider after column `index` to `percent` of the block's width,
 * taking from or giving to its two neighbours only, keeping every column at
 * least MIN_WIDTH and the total at 100.
 */
export function dragDivider(widths: readonly number[], index: number, percent: number, snap = true): number[] {
  const before = widths.slice(0, index + 1).reduce((a, b) => a + b, 0);
  const pair = widths[index]! + widths[index + 1]!;
  const start = before - widths[index]!;
  let left = Math.round(percent) - start;
  if (snap && widths.length === 2) {
    const near = SNAPS.find((s) => Math.abs(left - s) <= 2);
    if (near !== undefined) left = near;
  }
  left = Math.max(MIN_WIDTH, Math.min(pair - MIN_WIDTH, left));
  const next = [...widths];
  next[index] = left;
  next[index + 1] = pair - left;
  return next;
}

/** Sets one column's width exactly; the others share the rest in proportion. Null when it cannot fit. */
export function setWidth(widths: readonly number[], index: number, value: number): number[] | null {
  const count = widths.length;
  const width = Math.round(value);
  const others = 100 - width;
  if (!(width >= MIN_WIDTH) || others < MIN_WIDTH * (count - 1)) return null;
  const rest = widths.filter((_, i) => i !== index);
  const total = rest.reduce((a, b) => a + b, 0);
  const shares = rest.map((w) => Math.max(MIN_WIDTH, Math.round((w / total) * others)));
  shares[shares.length - 1] = others - shares.slice(0, -1).reduce((a, b) => a + b, 0);
  if (shares.some((s) => s < MIN_WIDTH)) return null;
  const next: number[] = [];
  let k = 0;
  for (let i = 0; i < count; i += 1) next.push(i === index ? width : shares[k++]!);
  return next;
}

/** Moves the item at `from` to `to` in a 1-based order list (`order` and `stack` tokens). */
export function moveInOrder(order: readonly number[], from: number, to: number): number[] {
  const next = [...order];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * CSS for the layout tokens used on a page. Every selector is scoped to a token
 * class on a `.columns` block, so blocks without tokens are untouched. Tokens
 * that do not validate for their block are ignored, matching `readLayout`.
 */
export function columnsLayoutCss(optionLists: readonly (readonly string[])[]): string {
  const seen = new Set<string>();
  let css = "";
  // Grid items default to min-width:auto, so a wide image can blow out a column. Keep cells shrinkable.
  if (optionLists.length > 0) css += `.columns>div{min-width:0}.columns img,.columns picture{max-width:100%;height:auto}`;
  // Equal columns write no width token, so they would take their layout only from the theme's
  // block CSS. A site locked to an older theme package may not have that rule: state it here.
  if (optionLists.some((options) => !options.some((option) => option.startsWith("cols-")))) {
    css += `@media(min-width:${STACK_BREAKPOINT}){.columns:not([class*="cols-"]){display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr)}}`;
  }
  for (const options of optionLists) {
    for (const option of options) {
      if (seen.has(option) || !TOKEN.test(option)) continue;
      seen.add(option);
      const values = numbers(option);
      const kind = option.slice(0, option.indexOf("-"));
      if (kind === "cols") {
        if (!validWidths(values, values.length)) continue;
        css += `@media(min-width:${STACK_BREAKPOINT}){.columns.${option}{display:grid;grid-auto-flow:row;grid-template-columns:${values.map((v) => `${v}fr`).join(" ")}}}`;
      } else if (isPermutation(values, values.length)) {
        const rules = values.map((slot, cell) => `.columns.${option}>:nth-child(${cell + 1}){order:${slot}}`).join("");
        css += kind === "order" ? `@media(min-width:${STACK_BREAKPOINT}){${rules}}` : `@media(max-width:calc(${STACK_BREAKPOINT} - 0.02px)){${rules}}`;
      }
    }
  }
  return css;
}

/** The cells (0-based source indexes) in the order they appear when stacked. */
export function stackedCells(stack: readonly number[]): number[] {
  return stack.map((slot, cell) => ({ slot, cell })).sort((a, b) => a.slot - b.slot).map((entry) => entry.cell);
}

/** The `stack` list for cells shown in this order. */
export function stackFromCells(cells: readonly number[]): number[] {
  const stack = new Array<number>(cells.length).fill(1);
  cells.forEach((cell, slot) => {
    stack[cell] = slot + 1;
  });
  return stack;
}
