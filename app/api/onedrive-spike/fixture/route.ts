import { NextResponse } from "next/server";
import { oneDriveSpikeEnabled } from "@/lib/onedrive/spike-config";
import { buildSpikeFixtureDocx } from "@/lib/onedrive/spike-docx";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET() {
  if (!oneDriveSpikeEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  }
  const bytes = buildSpikeFixtureDocx();
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "content-disposition": 'attachment; filename="fixture.docx"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
