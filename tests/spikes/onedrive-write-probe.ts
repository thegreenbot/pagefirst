#!/usr/bin/env tsx
/**
 * CLI helper for OneDrive staging spike Step 5 (#348).
 * Exercises simple PUT and createUploadSession (including mid-session Word edits)
 * outside browser CSP/CORS constraints. Never logs access tokens.
 *
 * Usage:
 *   ONEDRIVE_SPIKE_TOKEN=... npx tsx tests/spikes/onedrive-write-probe.ts <command> [args...]
 *
 * Commands:
 *   upload [localPath] [remotePath]            PUT fixture (default: generated fixture -> pagefirst-spike/fixture.docx)
 *   meta <itemId>                              GET item metadata and eTag
 *   verify <itemId>                            Download via Graph and run verifySpikeDocx
 *   put-stale <itemId> <staleETag> [localPath] Simple PUT /content with If-Match: <staleETag> (expect 412)
 *   put-fresh <itemId> <freshETag> [localPath] Simple PUT /content with If-Match: <freshETag> (expect 200)
 *   session-stale <itemId> <staleETag>         createUploadSession with If-Match: <staleETag> (expect 412)
 *   session-create <itemId> <eTag> [defer]     createUploadSession with If-Match: <eTag> (prints uploadUrl)
 *   session-commit <uploadUrl> [localPath] [itemId] [eTag]
 *                                              PUT bytes to uploadUrl; if itemId+eTag supplied, also send deferred commit metadata PUT
 *   delete <itemId>                            DELETE disposable item
 */

import { readFileSync } from "node:fs";
import { isOneDriveItemId } from "../../lib/onedrive/ids";
import {
  buildSpikeFixtureDocx,
  downloadSpikeDocxFromGraph,
  isAllowedMicrosoftDownloadUrl,
  verifySpikeDocx,
} from "../../lib/onedrive/spike-docx";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function requireToken(): string {
  const token = (process.env.ONEDRIVE_SPIKE_TOKEN ?? "").trim();
  if (!token) {
    console.error("Set ONEDRIVE_SPIKE_TOKEN in the environment (never pass tokens as CLI args).");
    process.exit(2);
  }
  return token;
}

function requireItemId(raw: string | undefined): string {
  if (!raw || !isOneDriveItemId(raw)) {
    console.error("Valid OneDrive itemId is required.");
    process.exit(2);
  }
  return raw;
}

function loadPayload(localPath?: string): Uint8Array {
  return localPath ? new Uint8Array(readFileSync(localPath)) : buildSpikeFixtureDocx();
}

function printResponse(label: string, status: number, body: unknown): void {
  console.log(JSON.stringify({ label, status, body }, null, 2));
}

async function readSafeJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 500);
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const token = requireToken();
  const auth = { Authorization: `Bearer ${token}` };

  switch (command) {
    case "upload": {
      const bytes = loadPayload(args[0]);
      const remotePath = (args[1] || "pagefirst-spike/fixture.docx").replace(/^\/+/, "");
      const encodedPath = remotePath.split("/").map(encodeURIComponent).join("/");
      const res = await fetch(`${GRAPH_BASE}/me/drive/root:/${encodedPath}:/content`, {
        method: "PUT",
        headers: { ...auth, "Content-Type": DOCX_MIME },
        body: Buffer.from(bytes),
        signal: AbortSignal.timeout(30_000),
      });
      printResponse("upload", res.status, await readSafeJson(res));
      break;
    }

    case "meta": {
      const itemId = requireItemId(args[0]);
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}?$select=id,name,eTag,cTag,size,lastModifiedDateTime,webUrl`, {
        headers: auth,
        signal: AbortSignal.timeout(15_000),
      });
      printResponse("meta", res.status, await readSafeJson(res));
      break;
    }

    case "verify": {
      const itemId = requireItemId(args[0]);
      const result = await downloadSpikeDocxFromGraph(token, itemId);
      if (result.status !== 200 || !result.bytes) {
        printResponse("verify", result.status, { error: result.error });
        process.exit(1);
      }
      const verification = verifySpikeDocx(result.bytes);
      printResponse("verify", 200, verification);
      if (!verification.passed) process.exit(1);
      break;
    }

    case "put-stale":
    case "put-fresh": {
      const itemId = requireItemId(args[0]);
      const eTag = args[1];
      if (!eTag) {
        console.error(`Usage: ${command} <itemId> <eTag> [localPath]`);
        process.exit(2);
      }
      const bytes = loadPayload(args[2]);
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}/content`, {
        method: "PUT",
        headers: { ...auth, "Content-Type": DOCX_MIME, "If-Match": eTag },
        body: Buffer.from(bytes),
        signal: AbortSignal.timeout(30_000),
      });
      printResponse(command, res.status, await readSafeJson(res));
      break;
    }

    case "session-stale":
    case "session-create": {
      const itemId = requireItemId(args[0]);
      const eTag = args[1];
      const deferCommit = args[2] === "defer";
      if (!eTag) {
        console.error(`Usage: ${command} <itemId> <eTag> [defer]`);
        process.exit(2);
      }
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}/createUploadSession`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json", "If-Match": eTag },
        body: JSON.stringify({
          item: { "@microsoft.graph.conflictBehavior": "replace" },
          ...(deferCommit ? { deferCommit: true } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      printResponse(command, res.status, await readSafeJson(res));
      break;
    }

    case "session-commit": {
      const uploadUrl = args[0];
      if (!uploadUrl || !isAllowedMicrosoftDownloadUrl(uploadUrl)) {
        console.error("Valid HTTPS Microsoft uploadUrl is required.");
        process.exit(2);
      }
      const bytes = loadPayload(args[1]);
      const itemId = args[2];
      const eTag = args[3];
      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": DOCX_MIME,
          "Content-Range": `bytes 0-${bytes.byteLength - 1}/${bytes.byteLength}`,
        },
        body: Buffer.from(bytes),
        signal: AbortSignal.timeout(30_000),
      });
      printResponse("session-upload-bytes", uploadRes.status, await readSafeJson(uploadRes));
      if (itemId && eTag) {
        const validItemId = requireItemId(itemId);
        const commitRes = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(validItemId)}`, {
          method: "PUT",
          headers: { ...auth, "Content-Type": "application/json", "If-Match": eTag },
          body: JSON.stringify({
            "@microsoft.graph.conflictBehavior": "replace",
            "@microsoft.graph.sourceUrl": uploadUrl,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        printResponse("session-deferred-commit", commitRes.status, await readSafeJson(commitRes));
      }
      break;
    }

    case "delete": {
      const itemId = requireItemId(args[0]);
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}`, {
        method: "DELETE",
        headers: auth,
        signal: AbortSignal.timeout(15_000),
      });
      printResponse("delete", res.status, res.status === 204 ? { deleted: true } : await readSafeJson(res));
      break;
    }

    default:
      console.error(
        "Usage: ONEDRIVE_SPIKE_TOKEN=... npx tsx tests/spikes/onedrive-write-probe.ts <upload|meta|verify|put-stale|put-fresh|session-stale|session-create|session-commit|delete> ...",
      );
      process.exit(2);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
