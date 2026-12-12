import { GOOGLE_PROVIDER } from "@/lib/content/provider";
import { googleContentProvider, type GoogleClient } from "@/lib/google/content-provider";
import type { ServiceContext } from "@/lib/service/context";

/** A Google `ServiceContext.source` for tests: a token, plus an optional fake Docs transport and folder allow-list. */
export function googleSource(accessToken: string | null, google?: GoogleClient, folderIds?: readonly string[]): ServiceContext["source"] {
  return {
    provider: GOOGLE_PROVIDER,
    accessToken,
    ...(folderIds ? { folderIds } : {}),
    ...(google ? { adapter: googleContentProvider(google) } : {}),
  };
}
