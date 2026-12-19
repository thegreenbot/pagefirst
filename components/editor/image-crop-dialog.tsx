"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  fitAspectCrop,
  fullCropRect,
  isFullCrop,
  moveCropRect,
  resizeCropRect,
  toPixelCrop,
  type AspectPreset,
  type CropHandle,
  type CropRect,
} from "@/lib/editor/crop";

const PRESETS: { id: AspectPreset; label: string }[] = [
  { id: "free", label: "Free" },
  { id: "1:1", label: "1:1" },
  { id: "4:3", label: "4:3" },
  { id: "16:9", label: "16:9" },
];

const HANDLES: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const HANDLE_LABELS: Record<CropHandle, string> = {
  nw: "Resize top-left corner",
  n: "Resize top edge",
  ne: "Resize top-right corner",
  e: "Resize right edge",
  se: "Resize bottom-right corner",
  s: "Resize bottom edge",
  sw: "Resize bottom-left corner",
  w: "Resize left edge",
};

const HANDLE_POSITIONS: Record<CropHandle, string> = {
  nw: "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize z-20",
  n: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize z-10",
  ne: "left-full top-0 -translate-x-1/2 -translate-y-1/2 cursor-nesw-resize z-20",
  e: "left-full top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize z-10",
  se: "left-full top-full -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize z-20",
  s: "left-1/2 top-full -translate-x-1/2 -translate-y-1/2 cursor-ns-resize z-10",
  sw: "left-0 top-full -translate-x-1/2 -translate-y-1/2 cursor-nesw-resize z-20",
  w: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize z-10",
};

type DragState =
  | {
      mode: "move";
      pointerId: number;
      startX: number;
      startY: number;
      startCrop: CropRect;
      scaleX: number;
      scaleY: number;
    }
  | {
      mode: "resize";
      handle: CropHandle;
      pointerId: number;
      startX: number;
      startY: number;
      startCrop: CropRect;
      scaleX: number;
      scaleY: number;
    };

function outputMimeFor(sourceType: string): { mime: string; quality?: number } {
  if (sourceType === "image/jpeg") return { mime: "image/jpeg", quality: 0.92 };
  if (sourceType === "image/webp") return { mime: "image/webp", quality: 0.92 };
  return { mime: "image/png" };
}

function arrowDelta(key: string, shiftKey: boolean, width: number, height: number): { dx: number; dy: number } | null {
  const frac = shiftKey ? 0.1 : 0.02;
  switch (key) {
    case "ArrowLeft":
      return { dx: -width * frac, dy: 0 };
    case "ArrowRight":
      return { dx: width * frac, dy: 0 };
    case "ArrowUp":
      return { dx: 0, dy: -height * frac };
    case "ArrowDown":
      return { dx: 0, dy: height * frac };
    default:
      return null;
  }
}

export function ImageCropDialog({
  sourceBlob,
  initialCrop = null,
  isCropped,
  sandboxSignedIn,
  loginHref,
  onApply,
  onResetToOriginal,
  onCancel,
  onError,
}: {
  sourceBlob: Blob;
  initialCrop?: CropRect | null;
  isCropped: boolean;
  sandboxSignedIn: boolean;
  loginHref: string;
  onApply: (blob: Blob, crop: CropRect) => void;
  onResetToOriginal: () => void;
  onCancel: () => void;
  onError: (msg: string) => void;
}) {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [preset, setPreset] = useState<AspectPreset>("free");
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [applying, setApplying] = useState(false);

  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cropFrameRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const didInitialFocusRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const url = URL.createObjectURL(sourceBlob);
    setSourceUrl(url);
    setNatural(null);
    setCrop(null);
    setPreset("free");
    didInitialFocusRef.current = false;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [sourceBlob]);

  useEffect(() => {
    if (natural && !didInitialFocusRef.current) {
      didInitialFocusRef.current = true;
      cropFrameRef.current?.focus();
    } else if (!natural && !didInitialFocusRef.current) {
      dialogRef.current?.focus();
    }
  }, [natural]);

  function handlePreset(next: AspectPreset) {
    setPreset(next);
    if (!natural) return;
    setCrop((prev) => fitAspectCrop(prev ?? fullCropRect(natural.width, natural.height), next, natural.width, natural.height));
  }

  function handleResetButton() {
    if (isCropped) {
      onResetToOriginal();
      return;
    }
    setPreset("free");
    if (natural) setCrop(fullCropRect(natural.width, natural.height));
  }

  function applyCrop() {
    if (!natural || !crop || !imgRef.current || applying) return;
    if (isFullCrop(crop, natural.width, natural.height)) {
      if (isCropped) onResetToOriginal();
      else onCancel();
      return;
    }

    const { sx, sy, sw, sh } = toPixelCrop(crop, natural.width, natural.height);
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      onError("Could not crop image in this browser.");
      return;
    }

    const { mime, quality } = outputMimeFor(sourceBlob.type);
    setApplying(true);
    try {
      ctx.drawImage(imgRef.current, sx, sy, sw, sh, 0, 0, sw, sh);
      canvas.toBlob(
        (blob) => {
          if (!mountedRef.current) return;
          setApplying(false);
          if (!blob) {
            onError("Could not export cropped image.");
            return;
          }
          onApply(blob, crop);
        },
        mime,
        quality,
      );
    } catch {
      if (!mountedRef.current) return;
      setApplying(false);
      onError("Could not crop image.");
    }
  }

  function startMove(event: PointerEvent<HTMLDivElement>) {
    if (!natural || !crop || !stageRef.current) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const stageRect = stageRef.current.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    cropFrameRef.current?.focus();
    dragRef.current = {
      mode: "move",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startCrop: crop,
      scaleX: natural.width / stageRect.width,
      scaleY: natural.height / stageRect.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function startResize(handle: CropHandle, event: PointerEvent<HTMLButtonElement>) {
    if (!natural || !crop || !stageRef.current) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const stageRect = stageRef.current.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    dragRef.current = {
      mode: "resize",
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startCrop: crop,
      scaleX: natural.width / stageRect.width,
      scaleY: natural.height / stageRect.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || !natural || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const dx = (event.clientX - drag.startX) * drag.scaleX;
    const dy = (event.clientY - drag.startY) * drag.scaleY;
    if (drag.mode === "move") {
      setCrop(moveCropRect(drag.startCrop, dx, dy, natural.width, natural.height));
    } else {
      setCrop(resizeCropRect(drag.startCrop, drag.handle, dx, dy, preset, natural.width, natural.height));
    }
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handleFrameKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!natural) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      applyCrop();
      return;
    }
    const delta = arrowDelta(event.key, event.shiftKey, natural.width, natural.height);
    if (delta) {
      event.preventDefault();
      event.stopPropagation();
      setCrop((prev) => moveCropRect(prev ?? fullCropRect(natural.width, natural.height), delta.dx, delta.dy, natural.width, natural.height));
    }
  }

  function handleResizeKeyDown(handle: CropHandle, event: KeyboardEvent<HTMLButtonElement>) {
    if (!natural) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      applyCrop();
      return;
    }
    const delta = arrowDelta(event.key, event.shiftKey, natural.width, natural.height);
    if (delta) {
      event.preventDefault();
      event.stopPropagation();
      setCrop((prev) =>
        resizeCropRect(prev ?? fullCropRect(natural.width, natural.height), handle, delta.dx, delta.dy, preset, natural.width, natural.height),
      );
    }
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.stopPropagation();
    }
  }

  const pixelSize = natural && crop ? toPixelCrop(crop, natural.width, natural.height) : null;
  const cropBoxStyle =
    natural && crop
      ? {
          left: `${(crop.x / natural.width) * 100}%`,
          top: `${(crop.y / natural.height) * 100}%`,
          width: `${(crop.width / natural.width) * 100}%`,
          height: `${(crop.height / natural.height) * 100}%`,
        }
      : undefined;

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div aria-hidden className="fixed inset-0 z-40 bg-black/40" onClick={onCancel} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Crop image"
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100vw-2rem)] flex-col gap-4 overflow-y-auto rounded-xl border border-rule bg-paper p-4 text-ink shadow-xl focus:outline-none sm:max-w-2xl sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-serif text-xl text-ink">Crop image</h2>
              <p className="mt-1 text-xs text-ink-soft">
                Crops are temporary in the Sandbox and discarded on reload.{" "}
                {sandboxSignedIn ? (
                  <Link href="/library" prefetch={false} className="text-green underline underline-offset-2">
                    Open your workspace
                  </Link>
                ) : (
                  <a href={loginHref} className="text-green underline underline-offset-2">
                    Sign in to keep edits
                  </a>
                )}
              </p>
            </div>
            {pixelSize ? (
              <p aria-live="polite" className="shrink-0 text-xs tabular-nums text-ink-soft">
                {pixelSize.sw} × {pixelSize.sh} px
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Aspect ratio">
            {PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handlePreset(item.id)}
                  className={`min-h-9 rounded-md border px-3 text-sm pointer-coarse:min-h-11 ${
                    active ? "border-green bg-green text-paper" : "border-rule bg-paper text-ink hover:bg-paper-2"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-40 items-center justify-center rounded-lg border border-rule bg-paper-2 p-5">
            {sourceUrl ? (
              <div ref={stageRef} className="relative inline-block w-fit max-w-full leading-none">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={imgRef}
                  src={sourceUrl}
                  alt="Image to crop"
                  draggable={false}
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    const width = img.naturalWidth;
                    const height = img.naturalHeight;
                    if (width <= 0 || height <= 0) {
                      onError("Could not read image dimensions.");
                      return;
                    }
                    setNatural({ width, height });
                    setCrop(initialCrop ? fitAspectCrop(initialCrop, "free", width, height) : fullCropRect(width, height));
                  }}
                  onError={() => onError("Could not load image for cropping.")}
                  className="pointer-events-none block h-auto max-h-[45dvh] w-auto max-w-full select-none"
                />
                {cropBoxStyle ? (
                  <>
                    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                      <div className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" style={cropBoxStyle} />
                    </div>
                    <div
                      ref={cropFrameRef}
                      tabIndex={0}
                      role="application"
                      aria-label="Crop selection"
                      style={cropBoxStyle}
                      onPointerDown={startMove}
                      onPointerMove={handlePointerMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onKeyDown={handleFrameKeyDown}
                      className="absolute cursor-move touch-none select-none border-2 border-paper shadow-[inset_0_0_0_1px_rgba(26,71,56,0.9)] focus:outline-none focus-visible:ring-2 focus-visible:ring-green focus-visible:ring-offset-1"
                    >
                      <div aria-hidden className="pointer-events-none absolute inset-0">
                        <span className="absolute inset-y-0 left-1/3 border-l border-paper/50" />
                        <span className="absolute inset-y-0 left-2/3 border-l border-paper/50" />
                        <span className="absolute inset-x-0 top-1/3 border-t border-paper/50" />
                        <span className="absolute inset-x-0 top-2/3 border-t border-paper/50" />
                      </div>
                      {HANDLES.map((handle) => (
                        <button
                          key={handle}
                          type="button"
                          tabIndex={0}
                          data-crop-handle={handle}
                          aria-label={HANDLE_LABELS[handle]}
                          onPointerDown={(event) => startResize(handle, event)}
                          onPointerMove={handlePointerMove}
                          onPointerUp={endDrag}
                          onPointerCancel={endDrag}
                          onKeyDown={(event) => handleResizeKeyDown(handle, event)}
                          className={`absolute flex h-7 w-7 touch-none items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-green pointer-coarse:h-11 pointer-coarse:w-11 ${HANDLE_POSITIONS[handle]}`}
                        >
                          <span
                            aria-hidden
                            className="h-3 w-3 rounded-full border-2 border-paper bg-green shadow-sm"
                          />
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          <p className="text-xs text-ink-soft">
            Drag to move or use arrow keys to nudge (hold Shift for larger steps). Press Enter to apply or Escape to cancel.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
            <button
              type="button"
              onClick={handleResetButton}
              disabled={!natural || applying}
              className="min-h-10 rounded-md border border-rule bg-paper px-3 text-sm text-ink hover:bg-paper-2 disabled:opacity-40 pointer-coarse:min-h-11"
            >
              Reset crop
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancel}
                disabled={applying}
                className="min-h-10 rounded-md border border-rule bg-paper px-4 text-sm text-ink hover:bg-paper-2 disabled:opacity-40 pointer-coarse:min-h-11"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={applyCrop}
                disabled={!natural || !crop || applying}
                className="min-h-10 rounded-md bg-green px-4 text-sm text-paper hover:opacity-90 disabled:opacity-40 pointer-coarse:min-h-11"
              >
                {applying ? "Applying…" : "Apply crop"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
