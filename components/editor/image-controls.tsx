"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CropRect } from "@/lib/editor/crop";
import type { NodeRect } from "@/lib/editor/insertion-slots";
import type { Op, Prose } from "@/lib/page/types";
import { ImageCropDialog } from "@/components/editor/image-crop-dialog";
import { useCompactChrome, useKeyboardInset } from "@/components/editor/use-viewport";

const RASTER_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024;
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

const pill =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-rule bg-paper px-4 text-sm text-ink shadow-md pointer-coarse:min-h-11";
const sheetAction =
  "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-rule bg-paper px-3 text-sm text-ink disabled:opacity-40";
const toolButton =
  "inline-flex h-9 min-w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm text-ink hover:bg-rule disabled:opacity-40 pointer-coarse:h-11 pointer-coarse:min-w-11";

export type SandboxCropControls = {
  resolveBlob: (driveFileId: string) => Blob | null;
  initialCrop: CropRect | null;
  isCropped: boolean;
  sandboxSignedIn: boolean;
  loginHref: string;
  onApplyCrop: (blob: Blob, crop: CropRect) => void;
  onResetCrop: () => void;
  onOpenChange?: (open: boolean) => void;
};

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "Upload failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorText(data: unknown, response: Response): string {
  if (isRecord(data) && typeof data.error === "string" && data.error) return data.error;
  return `Upload failed (${response.status})`;
}

/** Uploads to the account's media store and returns the new media id (#353). Throws a readable message. */
export async function uploadWorkspaceImage(file: File): Promise<string> {
  if (!RASTER_TYPES.includes(file.type)) throw new Error("Choose a PNG, JPEG, GIF, or WebP image.");
  const body = new FormData();
  body.append("file", file);
  const response = await fetch("/api/media", { method: "POST", body });
  const data = await readJson(response);
  const id = isRecord(data) && typeof data.driveFileId === "string" ? data.driveFileId : "";
  if (!response.ok || !id) throw new Error(errorText(data, response));
  return id;
}

/** Opens the file chooser. Call from a click handler so the browser allows it. */
export function pickImageFile(onPick: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ACCEPT;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) onPick(file);
  });
  input.click();
}

/**
 * Canvas image helpers for the quiet editor. On phone/narrow: an "Image options"
 * pill opens a bottom sheet (Replace, Crop disabled outside sandbox, Alt text, Remove, Done)
 * that lifts with the software keyboard. On desktop: a toolbar above the image
 * with Replace / Crop / Details; Details reveals Alt text, Caption, and Remove.
 */
export function ImageControls({
  node,
  rect,
  onEdit,
  onReport,
  onRemove,
  storeLocalImage,
  sandboxCrop,
}: {
  node: Prose;
  rect: NodeRect;
  onEdit: (op: Op) => boolean;
  onReport: (message: string) => void;
  onRemove: () => void;
  storeLocalImage?: (file: File) => string;
  sandboxCrop?: SandboxCropControls;
}) {
  const compact = useCompactChrome();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropBlob, setCropBlob] = useState<Blob | null>(null);
  const driveFileId = node.image?.driveFileId ?? "";
  const altText = node.image?.alt ?? "";
  const captionText = node.text ?? "";
  const [alt, setAlt] = useState(altText);
  const [caption, setCaption] = useState(captionText);
  const [uploading, setUploading] = useState(false);
  const [altFocused, setAltFocused] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const keyboardInset = useKeyboardInset(compact && open);
  const onCropOpenChangeRef = useRef(sandboxCrop?.onOpenChange);
  onCropOpenChangeRef.current = sandboxCrop?.onOpenChange;

  useEffect(() => {
    setAlt(altText);
  }, [altText, node.id]);
  useEffect(() => {
    setCaption(captionText);
  }, [captionText, node.id]);
  useEffect(() => {
    setOpen(false);
    setDetails(false);
    setCropOpen(false);
    setCropBlob(null);
  }, [node.id]);
  useEffect(() => {
    onCropOpenChangeRef.current?.(cropOpen);
    return () => {
      if (cropOpen) onCropOpenChangeRef.current?.(false);
    };
  }, [cropOpen]);

  async function upload(file: File) {
    setUploading(true);
    try {
      if (storeLocalImage) {
        if (!RASTER_TYPES.includes(file.type)) throw new Error("Choose a PNG, JPEG, GIF, or WebP image.");
        if (file.size === 0 || file.size > MAX_LOCAL_IMAGE_BYTES) throw new Error("Choose an image up to 5 MB.");
        onEdit({ op: "setImage", nodeId: node.id, driveFileId: storeLocalImage(file), alt });
        return;
      }
      const id = await uploadWorkspaceImage(file);
      onEdit({ op: "setImage", nodeId: node.id, driveFileId: id, alt });
    } catch (error) {
      onReport(messageOf(error));
    } finally {
      setUploading(false);
    }
  }

  function commitAlt() {
    if (alt === altText) return;
    const ok = onEdit({ op: "setImage", nodeId: node.id, driveFileId, alt });
    if (!ok) setAlt(altText);
  }

  function commitCaption() {
    if (caption === captionText) return;
    const ok = onEdit({ op: "replaceText", nodeId: node.id, text: caption });
    if (!ok) setCaption(captionText);
  }

  function pickFile() {
    fileInput.current?.click();
  }

  function openCrop() {
    if (!sandboxCrop) return;
    commitAlt();
    const blob = sandboxCrop.resolveBlob(driveFileId);
    if (!blob) {
      onReport("Original image is not available to crop.");
      return;
    }
    setDetails(false);
    setOpen(false);
    setCropBlob(blob);
    setCropOpen(true);
  }

  const cropDialog =
    cropOpen && sandboxCrop && cropBlob ? (
      <ImageCropDialog
        sourceBlob={cropBlob}
        initialCrop={sandboxCrop.initialCrop}
        isCropped={sandboxCrop.isCropped}
        sandboxSignedIn={sandboxCrop.sandboxSignedIn}
        loginHref={sandboxCrop.loginHref}
        onApply={(blob, crop) => {
          setCropOpen(false);
          setCropBlob(null);
          sandboxCrop.onApplyCrop(blob, crop);
        }}
        onResetToOriginal={() => {
          setCropOpen(false);
          setCropBlob(null);
          sandboxCrop.onResetCrop();
        }}
        onCancel={() => {
          setCropOpen(false);
          setCropBlob(null);
        }}
        onError={(message) => {
          setCropOpen(false);
          setCropBlob(null);
          onReport(message);
        }}
      />
    ) : null;

  const fileField = (
    <input
      ref={fileInput}
      type="file"
      accept={ACCEPT}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      disabled={uploading}
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }}
    />
  );

  if (compact) {
    return (
      <div className="pointer-events-none absolute inset-0 z-20">
        {fileField}
        <div
          className="pointer-events-auto absolute left-1/2 -translate-x-1/2"
          style={{ top: Math.max(8, rect.top - 48) }}
        >
          <button
            type="button"
            className={pill}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <span aria-hidden>▭</span>
            Image options
          </button>
        </div>
        {open ? (
          <>
            <div
              aria-hidden
              className="pointer-events-auto fixed inset-0 z-40 bg-black/30"
              onClick={() => {
                commitAlt();
                setOpen(false);
              }}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className="pointer-events-auto fixed inset-x-0 z-50 max-h-[85vh] overflow-auto rounded-t-2xl border border-rule bg-paper px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2 shadow-lg"
              style={{ bottom: keyboardInset }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  commitAlt();
                  setOpen(false);
                }
              }}
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-rule" aria-hidden />
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id={titleId} className="text-lg font-semibold text-ink">
                  Image
                </h2>
                <button
                  type="button"
                  className="min-h-11 rounded-full bg-green px-5 text-sm text-paper"
                  onClick={() => {
                    commitAlt();
                    setOpen(false);
                  }}
                >
                  Done
                </button>
              </div>
              <div className="mb-4 flex flex-wrap gap-3">
                <button type="button" className={sheetAction} disabled={uploading} onClick={pickFile}>
                  <span aria-hidden>▭</span>
                  {uploading ? "Uploading…" : "Replace"}
                </button>
                {sandboxCrop ? (
                  <button type="button" className={sheetAction} onClick={openCrop}>
                    <span aria-hidden>⛶</span>
                    Crop
                  </button>
                ) : (
                  <button type="button" className={sheetAction} disabled title="Crop is not available yet">
                    <span aria-hidden>⛶</span>
                    Crop
                  </button>
                )}
                {sandboxCrop?.isCropped ? (
                  <button
                    type="button"
                    className={sheetAction}
                    onClick={() => {
                      setOpen(false);
                      sandboxCrop.onResetCrop();
                    }}
                  >
                    Reset crop
                  </button>
                ) : null}
              </div>
              <label className="mb-4 grid gap-1.5 text-sm text-ink">
                <span className="font-medium">Alt text</span>
                <input
                  type="text"
                  value={alt}
                  aria-label="Alt text"
                  onFocus={() => setAltFocused(true)}
                  onBlur={() => {
                    setAltFocused(false);
                    commitAlt();
                  }}
                  onChange={(event) => setAlt(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="min-h-11 w-full rounded-lg border border-rule bg-paper px-3 text-base text-ink focus:border-ink focus:outline-none"
                />
              </label>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-ink hover:bg-rule"
                onClick={() => {
                  setOpen(false);
                  onRemove();
                }}
              >
                <span aria-hidden>🗑</span>
                Remove
              </button>
              {altFocused ? <span className="sr-only">Editing alt text</span> : null}
            </div>
          </>
        ) : null}
        {cropDialog}
      </div>
    );
  }

  const mid = (rect.left + rect.right) / 2;
  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {fileField}
      <div
        className="pointer-events-auto absolute z-30 flex -translate-x-1/2 flex-col items-center gap-1"
        style={{ top: Math.max(8, rect.top - 44), left: mid }}
      >
        <div
          role="toolbar"
          aria-label="Image"
          className="flex items-center gap-0.5 rounded-full border border-rule bg-paper p-1 shadow-md"
        >
          <button type="button" className={toolButton} disabled={uploading} onClick={pickFile}>
            <span aria-hidden>▭</span>
            Replace
          </button>
          {sandboxCrop ? (
            <button type="button" className={toolButton} onClick={openCrop}>
              <span aria-hidden>⛶</span>
              Crop
            </button>
          ) : (
            <button type="button" className={toolButton} disabled title="Crop is not available yet">
              <span aria-hidden>⛶</span>
              Crop
            </button>
          )}
          {sandboxCrop?.isCropped ? (
            <button type="button" className={toolButton} onClick={sandboxCrop.onResetCrop}>
              Reset crop
            </button>
          ) : null}
          <button
            type="button"
            className={`${toolButton} ${details ? "bg-rule" : ""}`}
            aria-expanded={details}
            aria-controls={details ? titleId : undefined}
            onClick={() => setDetails((value) => !value)}
          >
            <span aria-hidden>ℹ</span>
            Details
          </button>
        </div>
        {details ? (
          <div
            id={titleId}
            role="dialog"
            aria-label="Image details"
            className="w-72 rounded-lg border border-rule bg-paper p-3 text-ink shadow-lg"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                commitAlt();
                commitCaption();
                setDetails(false);
              }
            }}
          >
            <label className="mb-3 grid gap-1 text-sm">
              <span className="font-medium">Alt text</span>
              <input
                type="text"
                value={alt}
                aria-label="Alt text"
                onChange={(event) => setAlt(event.target.value)}
                onBlur={commitAlt}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="h-9 w-full border border-rule bg-paper px-2 text-sm focus:border-ink focus:outline-none"
              />
            </label>
            <label className="mb-3 grid gap-1 text-sm">
              <span className="font-medium">Caption</span>
              <input
                type="text"
                value={caption}
                aria-label="Caption"
                onChange={(event) => setCaption(event.target.value)}
                onBlur={commitCaption}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="h-9 w-full border border-rule bg-paper px-2 text-sm focus:border-ink focus:outline-none"
              />
            </label>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded px-2 text-sm hover:bg-rule"
              onClick={onRemove}
            >
              <span aria-hidden>🗑</span>
              Remove
            </button>
          </div>
        ) : null}
      </div>
      {cropDialog}
    </div>
  );
}
