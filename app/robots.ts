import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { hostnameFrom, surfaceForHostname } from "@/lib/http/hosts";

/** The app host should not be indexed. Marketing pages on the apex may be. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host") ?? "";
  const surface = surfaceForHostname(hostnameFrom(host.split(",")[0] ?? ""));
  if (surface === "app") {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  if (surface === "unified") {
    return {
      rules: {
        userAgent: "*",
        allow: ["/", "/pricing", "/docs", "/privacy", "/terms"],
        disallow: ["/library", "/edit", "/orgs", "/site", "/admin", "/plan", "/dev", "/published", "/api", "/oauth"],
      },
    };
  }
  return { rules: { userAgent: "*", allow: "/" } };
}
