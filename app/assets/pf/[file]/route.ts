import { previewAssetResponse } from "@/lib/publish/preview-response";

export const dynamic = "force-dynamic";

/** Deferred CSS (#59), island modules (#60) and fonts (#62) for published previews. Names are content hashes. */
export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params;
  if (!/^[a-f0-9]{16}\.(css|js|woff2)$/.test(file)) return previewAssetResponse(null);
  return previewAssetResponse(`assets/pf/${file}`);
}
