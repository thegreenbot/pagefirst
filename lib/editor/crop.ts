export type CropRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type AspectPreset = "free" | "1:1" | "4:3" | "16:9";

export type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const ASPECT_RATIOS: Record<AspectPreset, number | null> = {
  free: null,
  "1:1": 1,
  "4:3": 4 / 3,
  "16:9": 16 / 9,
};

const FULL_EPSILON = 0.5;

function safeDim(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 1;
}

export function fullCropRect(imageWidth: number, imageHeight: number): CropRect {
  return {
    x: 0,
    y: 0,
    width: Math.max(0, Number.isFinite(imageWidth) ? imageWidth : 0),
    height: Math.max(0, Number.isFinite(imageHeight) ? imageHeight : 0),
  };
}

export function minCropSize(imageWidth: number, imageHeight: number): number {
  const w = Number.isFinite(imageWidth) && imageWidth > 0 ? imageWidth : 1;
  const h = Number.isFinite(imageHeight) && imageHeight > 0 ? imageHeight : 1;
  return Math.max(1, Math.min(24, w, h));
}

export function clampCropRect(rect: CropRect, imageWidth: number, imageHeight: number): CropRect {
  const safeW = safeDim(imageWidth);
  const safeH = safeDim(imageHeight);
  const minW = Math.min(safeW, minCropSize(safeW, safeH));
  const minH = Math.min(safeH, minCropSize(safeW, safeH));
  const rawW = Number.isFinite(rect.width) ? rect.width : safeW;
  const rawH = Number.isFinite(rect.height) ? rect.height : safeH;
  const width = Math.min(safeW, Math.max(minW, rawW));
  const height = Math.min(safeH, Math.max(minH, rawH));
  const rawX = Number.isFinite(rect.x) ? rect.x : 0;
  const rawY = Number.isFinite(rect.y) ? rect.y : 0;
  const x = Math.min(safeW - width, Math.max(0, rawX));
  const y = Math.min(safeH - height, Math.max(0, rawY));
  return { x, y, width, height };
}

export function isFullCrop(rect: CropRect, imageWidth: number, imageHeight: number): boolean {
  const safeW = safeDim(imageWidth);
  const safeH = safeDim(imageHeight);
  return (
    Math.abs(rect.x) <= FULL_EPSILON &&
    Math.abs(rect.y) <= FULL_EPSILON &&
    Math.abs(rect.width - safeW) <= FULL_EPSILON &&
    Math.abs(rect.height - safeH) <= FULL_EPSILON
  );
}

export function fitAspectCrop(
  current: CropRect,
  preset: AspectPreset,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  const safeW = safeDim(imageWidth);
  const safeH = safeDim(imageHeight);
  const base = clampCropRect(current, safeW, safeH);
  const ratio = ASPECT_RATIOS[preset];
  if (ratio === null) return base;

  const box = isFullCrop(base, safeW, safeH) ? fullCropRect(safeW, safeH) : base;
  const min = minCropSize(safeW, safeH);

  let width = box.width;
  let height = width / ratio;
  if (height > box.height) {
    height = box.height;
    width = height * ratio;
  }

  // If the current box is too small to preserve minCropSize at this ratio, expand within the full image.
  if (width < min || height < min) {
    if (ratio >= 1) {
      height = min;
      width = height * ratio;
    } else {
      width = min;
      height = width / ratio;
    }
    if (width > safeW) {
      width = safeW;
      height = width / ratio;
    }
    if (height > safeH) {
      height = safeH;
      width = height * ratio;
    }
  }

  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return clampCropRect(
    {
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
    },
    safeW,
    safeH,
  );
}

export function moveCropRect(
  rect: CropRect,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  const safeW = safeDim(imageWidth);
  const safeH = safeDim(imageHeight);
  const base = clampCropRect(rect, safeW, safeH);
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  return clampCropRect(
    {
      x: base.x + safeDx,
      y: base.y + safeDy,
      width: base.width,
      height: base.height,
    },
    safeW,
    safeH,
  );
}

export function resizeCropRect(
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  preset: AspectPreset,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  const safeW = safeDim(imageWidth);
  const safeH = safeDim(imageHeight);
  const base = clampCropRect(rect, safeW, safeH);
  const minW = Math.min(safeW, minCropSize(safeW, safeH));
  const minH = Math.min(safeH, minCropSize(safeW, safeH));
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;

  let left = base.x;
  let right = base.x + base.width;
  let top = base.y;
  let bottom = base.y + base.height;

  const ratio = ASPECT_RATIOS[preset];
  if (ratio === null) {
    if (handle.includes("w")) left = Math.min(right - minW, Math.max(0, left + safeDx));
    if (handle.includes("e")) right = Math.max(left + minW, Math.min(safeW, right + safeDx));
    if (handle.includes("n")) top = Math.min(bottom - minH, Math.max(0, top + safeDy));
    if (handle.includes("s")) bottom = Math.max(top + minH, Math.min(safeH, bottom + safeDy));
    return clampCropRect({ x: left, y: top, width: right - left, height: bottom - top }, safeW, safeH);
  }

  const cx = base.x + base.width / 2;
  const cy = base.y + base.height / 2;

  let maxW: number;
  let maxH: number;
  if (handle === "nw") {
    maxW = right;
    maxH = bottom;
  } else if (handle === "ne") {
    maxW = safeW - left;
    maxH = bottom;
  } else if (handle === "se") {
    maxW = safeW - left;
    maxH = safeH - top;
  } else if (handle === "sw") {
    maxW = right;
    maxH = safeH - top;
  } else if (handle === "n") {
    maxW = 2 * Math.min(cx, safeW - cx);
    maxH = bottom;
  } else if (handle === "s") {
    maxW = 2 * Math.min(cx, safeW - cx);
    maxH = safeH - top;
  } else if (handle === "e") {
    maxW = safeW - left;
    maxH = 2 * Math.min(cy, safeH - cy);
  } else {
    maxW = right;
    maxH = 2 * Math.min(cy, safeH - cy);
  }

  const limitW = Math.min(maxW, maxH * ratio);
  const minRatioW = Math.max(minW, minH * ratio);
  const effectiveMinW = Math.min(limitW, minRatioW);

  let desiredW: number;
  if (handle === "n") {
    desiredW = (base.height - safeDy) * ratio;
  } else if (handle === "s") {
    desiredW = (base.height + safeDy) * ratio;
  } else if (handle === "e") {
    desiredW = base.width + safeDx;
  } else if (handle === "w") {
    desiredW = base.width - safeDx;
  } else {
    const candW = handle.includes("w") ? base.width - safeDx : base.width + safeDx;
    const candH = handle.includes("n") ? base.height - safeDy : base.height + safeDy;
    const deltaW = Math.abs(candW - base.width);
    const deltaH = Math.abs(candH - base.height) * ratio;
    desiredW = deltaW >= deltaH ? candW : candH * ratio;
  }

  const width = Math.min(limitW, Math.max(effectiveMinW, desiredW));
  const height = width / ratio;

  let x: number;
  let y: number;
  if (handle === "nw") {
    x = right - width;
    y = bottom - height;
  } else if (handle === "ne") {
    x = left;
    y = bottom - height;
  } else if (handle === "se") {
    x = left;
    y = top;
  } else if (handle === "sw") {
    x = right - width;
    y = top;
  } else if (handle === "n") {
    x = cx - width / 2;
    y = bottom - height;
  } else if (handle === "s") {
    x = cx - width / 2;
    y = top;
  } else if (handle === "e") {
    x = left;
    y = cy - height / 2;
  } else {
    x = right - width;
    y = cy - height / 2;
  }

  return clampCropRect({ x, y, width, height }, safeW, safeH);
}

export function toPixelCrop(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const maxW = Math.max(1, Math.round(safeDim(imageWidth)));
  const maxH = Math.max(1, Math.round(safeDim(imageHeight)));
  const rawX = Number.isFinite(rect.x) ? rect.x : 0;
  const rawY = Number.isFinite(rect.y) ? rect.y : 0;
  const rawW = Number.isFinite(rect.width) ? rect.width : maxW;
  const rawH = Number.isFinite(rect.height) ? rect.height : maxH;
  const sx = Math.min(maxW - 1, Math.max(0, Math.round(rawX)));
  const sy = Math.min(maxH - 1, Math.max(0, Math.round(rawY)));
  const sw = Math.min(maxW - sx, Math.max(1, Math.round(rawW)));
  const sh = Math.min(maxH - sy, Math.max(1, Math.round(rawH)));
  return { sx, sy, sw, sh };
}
