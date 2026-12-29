import { NextResponse } from "next/server";
import { isOneDriveItemId } from "@/lib/onedrive/ids";
import { oneDriveSpikeEnabled } from "@/lib/onedrive/spike-config";
import {
  downloadSpikeDocxFromGraph,
  SPIKE_MAX_DOCX_BYTES,
  verifySpikeDocx,
} from "@/lib/onedrive/spike-docx";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

function bearerToken(request: Request): string {
  const auth = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  return match ? match[1] : "";
}

async function readCappedRequestBody(request: Request): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > SPIKE_MAX_DOCX_BYTES) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SPIKE_MAX_DOCX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function POST(request: Request) {
  if (!oneDriveSpikeEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }

  const contentType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  let bytes: Uint8Array;

  if (contentType === "application/json") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
    }
    const itemId =
      body && typeof body === "object" && !Array.isArray(body) ? (body as { itemId?: unknown }).itemId : undefined;
    if (typeof itemId !== "string" || !isOneDriveItemId(itemId)) {
      return NextResponse.json({ ok: false, error: "Invalid OneDrive itemId." }, { status: 400, headers: NO_STORE });
    }
    const token = bearerToken(request);
    if (!token) {
      return NextResponse.json({ ok: false, error: "Authorization bearer token is required." }, { status: 401, headers: NO_STORE });
    }
    const downloaded = await downloadSpikeDocxFromGraph(token, itemId);
    if (downloaded.status !== 200 || !downloaded.bytes) {
      return NextResponse.json(
        { ok: false, error: downloaded.error ?? "Failed to download DOCX from Graph." },
        { status: downloaded.status, headers: NO_STORE },
      );
    }
    bytes = downloaded.bytes;
  } else {
    const uploaded = await readCappedRequestBody(request);
    if (!uploaded || uploaded.byteLength === 0) {
      return NextResponse.json(
        { ok: false, error: "Uploaded DOCX body was empty or exceeded 10 MB." },
        { status: 413, headers: NO_STORE },
      );
    }
    bytes = uploaded;
  }

  try {
    const verification = verifySpikeDocx(bytes);
    return NextResponse.json({ ok: true, verification }, { status: 200, headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not parse DOCX package.";
    return NextResponse.json({ ok: false, error: message }, { status: 400, headers: NO_STORE });
  }
}
