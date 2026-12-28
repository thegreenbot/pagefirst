import { DEV_MOCK_SITE_ID, DEV_MOCK_STUDIO_SITE_ID, DEV_MOCK_SUB } from "./identity";
import { devMockMemory } from "./memory";
import { MARKETING_SITE_ID } from "@/lib/marketing/site";

export const DEV_MOCK_SITES = [
  { id: MARKETING_SITE_ID, name: "pagefirst.io (marketing)" },
  { id: DEV_MOCK_SITE_ID, name: "Personal site" },
  { id: DEV_MOCK_STUDIO_SITE_ID, name: "Studio" },
] as const;

export function isDevMockSiteId(siteId: string): boolean {
  return siteId === DEV_MOCK_SITE_ID || siteId === DEV_MOCK_STUDIO_SITE_ID || siteId === MARKETING_SITE_ID;
}

export function mockSiteIdsFor(sub: string): string[] {
  if (!devMockMemory() || sub !== DEV_MOCK_SUB) return [];
  return DEV_MOCK_SITES.map((site) => site.id);
}
