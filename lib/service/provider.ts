import { GOOGLE_PROVIDER, type ContentProvider, type ProviderId } from "@/lib/content/provider";
import { googleConfigured } from "@/lib/google/config";
import { googleContentProvider, googleTransport } from "@/lib/google/content-provider";
import { ServiceError, type ServiceContext } from "./context";
import { quotaSubject, withGoogleQuota } from "./quota";

const providers: Record<ProviderId, {
  configured: () => boolean;
  adapter: (ctx: ServiceContext) => ContentProvider;
}> = {
  [GOOGLE_PROVIDER]: {
    configured: googleConfigured,
    adapter: (ctx) => googleContentProvider(withGoogleQuota(googleTransport, quotaSubject(ctx))),
  },
};

export function providerFor(ctx: ServiceContext): ContentProvider {
  return ctx.source.adapter ?? providers[ctx.source.provider].adapter(ctx);
}

export function providerConfigured(ctx: ServiceContext): boolean {
  return providers[ctx.source.provider].configured();
}

export function contentToken(ctx: ServiceContext): string {
  if (!ctx.source.accessToken) throw new ServiceError("unauthenticated", "Not signed in");
  return ctx.source.accessToken;
}
