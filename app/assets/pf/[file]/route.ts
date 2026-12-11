import { serveMarketingSite } from "@/lib/marketing/serve";
import { previewAssetResponse } from "@/lib/publish/preview-response";

export const dynamic = "force-dynamic";

/** Deferred CSS (#59), island modules (#60) and fonts (#62) for published previews and marketing. Names are content hashes. */
export async function GET(request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params;
  if (!/^[a-f0-9]{16}\.(css|js|woff2)$/.test(file)) return previewAssetResponse(null);
  const marketing = await serveMarketingSite(request);
  if (marketing) return marketing;
  return previewAssetResponse(`assets/pf/${file}`);
}
