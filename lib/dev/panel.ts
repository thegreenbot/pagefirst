import { DEV_HTTP_FAULTS, type DevHttpFault, type DevSimState, type MockBatchLogEntry } from "./mock-docs";
import { devMockDocs } from "./docs";

/**
 * Shared shapes and parsers for the `/dev` panel and `/api/dev/*` routes (#267).
 * Everything here is inert unless a caller already checked `devMockEnabled()`.
 */

export const DEV_BATCH_LOG_DEFAULT = 20;

export type DevPanelSnapshot = {
  sim: DevSimState;
  docs: { id: string; title: string; revisionId: string; modifiedTime: string }[];
  batches: MockBatchLogEntry[];
};

export function panelSnapshot(batchLimit = DEV_BATCH_LOG_DEFAULT): DevPanelSnapshot {
  const mock = devMockDocs();
  return { sim: mock.getSim(), docs: mock.list(), batches: mock.batches(batchLimit) };
}

function isHttpFault(value: unknown): value is DevHttpFault {
  return typeof value === "number" && (DEV_HTTP_FAULTS as readonly number[]).includes(value);
}

/** Reads a POST body for knobs the panel can set. Unknown keys are ignored. */
export function parseSimPatch(body: unknown): { ok: true; patch: Partial<DevSimState> } | { ok: false; error: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object." };
  }
  const raw = body as Record<string, unknown>;
  const patch: Partial<DevSimState> = {};

  if ("httpStatus" in raw) {
    if (raw.httpStatus === null) patch.httpStatus = null;
    else if (isHttpFault(raw.httpStatus)) patch.httpStatus = raw.httpStatus;
    else return { ok: false, error: `httpStatus must be one of ${DEV_HTTP_FAULTS.join(", ")} or null.` };
  }
  if ("slowMs" in raw) {
    if (typeof raw.slowMs !== "number" || !Number.isFinite(raw.slowMs)) {
      return { ok: false, error: "slowMs must be a number." };
    }
    patch.slowMs = raw.slowMs;
  }
  if ("batchFailAfter" in raw) {
    if (raw.batchFailAfter === null) patch.batchFailAfter = null;
    else if (typeof raw.batchFailAfter === "number" && Number.isInteger(raw.batchFailAfter)) {
      patch.batchFailAfter = raw.batchFailAfter;
    } else {
      return { ok: false, error: "batchFailAfter must be an integer or null." };
    }
  }
  return { ok: true, patch };
}

export function parseFileId(body: unknown): { ok: true; fileId: string } | { ok: false; error: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Expected a JSON object." };
  }
  const fileId = (body as { fileId?: unknown }).fileId;
  if (typeof fileId !== "string" || !fileId.trim()) return { ok: false, error: "fileId is required." };
  return { ok: true, fileId: fileId.trim() };
}

/** Inserts collaborator text so the revision bumps and a stale commit conflicts. */
export function simulateDrift(fileId: string, text = " [drift]"): DevPanelSnapshot {
  const mock = devMockDocs();
  mock.editExternally(fileId, [{ insertText: { text, location: { index: 1 } } }]);
  return panelSnapshot();
}

/** Marks the first paragraph of a Doc as pending suggested edits. */
export function simulateSuggestions(fileId: string, paragraph = 0): DevPanelSnapshot {
  const mock = devMockDocs();
  mock.suggest(fileId, paragraph);
  return panelSnapshot();
}
