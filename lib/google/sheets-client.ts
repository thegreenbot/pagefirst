import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { googleTransport, type GoogleClient } from "@/lib/google/content-provider";
import { quotaSubject, withGoogleQuota } from "@/lib/service/quota";
import type { ServiceContext } from "@/lib/service/context";

/** Quota-wrapped Google client with Sheets methods, mock or live. */
export function sheetsClientFor(ctx: ServiceContext): GoogleClient {
  if (devMockEnabled()) return withGoogleQuota(devMockDocs().client(), quotaSubject(ctx));
  return withGoogleQuota(googleTransport, quotaSubject(ctx));
}
