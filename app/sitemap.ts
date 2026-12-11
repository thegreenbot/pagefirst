import type { MetadataRoute } from "next";
import { canonicalUrl } from "@/lib/http/hosts";

const PATHS = ["/", "/pricing", "/docs", "/privacy", "/terms"] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return PATHS.map((path) => ({ url: canonicalUrl(path) }));
}
