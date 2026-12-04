import type { MetadataRoute } from "next";
import { PRODUCTION_ORIGIN } from "@/lib/siteOrigin.mjs";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/privacy"].map((path) => ({
    url: new URL(path, PRODUCTION_ORIGIN).href,
  }));
}
