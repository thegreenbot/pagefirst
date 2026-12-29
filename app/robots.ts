import type { MetadataRoute } from "next";

/** Standalone app host must not be indexed. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
