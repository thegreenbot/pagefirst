import { NextResponse } from "next/server";
import { isProviderFileId } from "@/lib/content/ids";
import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { createMockOneDriveClient } from "@/lib/onedrive/client";
import { mapOneDriveError, oneDriveContentProvider } from "@/lib/onedrive/content-provider";
import { isOneDriveItemId } from "@/lib/onedrive/ids";
import { oneDriveSpikeEnabled } from "@/lib/onedrive/spike-config";
import { buildSpikeFixtureDocx, verifySpikeDocx } from "@/lib/onedrive/spike-docx";
import { isSafeId } from "@/lib/page/types";
import { ServiceError } from "@/lib/service/context";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

type SelfCheckItem = { name: string; ok: boolean; detail: string };

export async function GET() {
  if (!oneDriveSpikeEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }

  const checks: SelfCheckItem[] = [];
  const fixtureBytes = buildSpikeFixtureDocx();

  // 1. Fixture OOXML verification + ContentProvider readPage round-trip
  try {
    const verification = verifySpikeDocx(fixtureBytes);
    const client = createMockOneDriveClient([
      { id: "fixture!012345", name: "Fixture.docx", bytes: fixtureBytes, eTag: '"v1"' },
    ]);
    const provider = oneDriveContentProvider(client);
    const read = await provider.readPage("mock-tok", "fixture!012345");
    const children = read.page.sections[0]?.children ?? [];
    const imgNode = children.find((node) => node.kind === "prose" && node.tag === "img");
    const media = imgNode && imgNode.kind === "prose" && imgNode.image
      ? await read.readMedia(imgNode.image.driveFileId)
      : null;
    const ok =
      verification.passed &&
      children.length === 3 &&
      read.title === "Stable <title> & text" &&
      Boolean(media && media.mime === "image/png" && media.bytes.byteLength > 0);
    checks.push({
      name: "DOCX fixture round-trip (verifySpikeDocx + oneDriveContentProvider)",
      ok,
      detail: `tags=${verification.foundTags.join(",")} nodes=${children.length} media=${media ? media.bytes.byteLength : 0}B`,
    });
  } catch (err) {
    checks.push({
      name: "DOCX fixture round-trip (verifySpikeDocx + oneDriveContentProvider)",
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. Provider-scoped ID validation for Personal OneDrive `!` IDs vs Google ID rules
  const sampleId = "ABC123!456";
  const oneDriveOk = isOneDriveItemId(sampleId);
  const googleSafeRejected = !isSafeId(sampleId);
  const googleProviderRejected = !isProviderFileId(GOOGLE_PROVIDER, sampleId);
  checks.push({
    name: "Personal OneDrive `!` ID isolation",
    ok: oneDriveOk && googleSafeRejected && googleProviderRejected,
    detail: `id=${sampleId} isOneDriveItemId=${oneDriveOk} isSafeId=${!googleSafeRejected} isProviderFileId(google)=${!googleProviderRejected}`,
  });

  // 3. Stale eTag (412) and Word co-authoring lock (423) map to ServiceError conflict (409)
  try {
    const client = createMockOneDriveClient([
      { id: "ABC123!456", name: "Doc.docx", bytes: fixtureBytes, eTag: '"v1"' },
    ]);
    client.simulateExternalEdit("ABC123!456", fixtureBytes);
    let mapped412: ServiceError | null = null;
    try {
      await client.uploadContent("mock-tok", "ABC123!456", fixtureBytes, '"v1"');
    } catch (err) {
      mapped412 = mapOneDriveError(err, "upload failed", "mock-tok");
    }

    const latest = await client.getItemMeta("mock-tok", "ABC123!456");
    client.setLocked("ABC123!456", true);
    let mapped423: ServiceError | null = null;
    try {
      await client.uploadContent("mock-tok", "ABC123!456", fixtureBytes, latest.eTag);
    } catch (err) {
      mapped423 = mapOneDriveError(err, "upload failed", "mock-tok");
    }

    const ok =
      mapped412 instanceof ServiceError &&
      mapped412.code === "conflict" &&
      mapped412.status === 409 &&
      mapped423 instanceof ServiceError &&
      mapped423.code === "conflict" &&
      mapped423.status === 409;
    checks.push({
      name: "Mock 412 (stale eTag) and 423 (locked) map to 409 conflict",
      ok,
      detail: `412->${mapped412?.code ?? "none"}(${mapped412?.status ?? "?"}) 423->${mapped423?.code ?? "none"}(${mapped423?.status ?? "?"})`,
    });
  } catch (err) {
    checks.push({
      name: "Mock 412 (stale eTag) and 423 (locked) map to 409 conflict",
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  return NextResponse.json(
    { ok: checks.every((check) => check.ok), checks },
    { status: 200, headers: NO_STORE },
  );
}
