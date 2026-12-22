import type { MetadataRoute } from "next";
import { brands, FEATURED } from "@/lib/data";
import { pairSlug } from "@/lib/overlap";

const BASE = "https://chainvenn.marcdevens.com";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: BASE, changeFrequency: "monthly", priority: 1 },
    ...FEATURED.map(([a, b]) => ({ url: `${BASE}/${pairSlug(a, b)}`, changeFrequency: "monthly" as const })),
    ...brands.map((b) => ({ url: `${BASE}/${b.slug}`, changeFrequency: "monthly" as const })),
  ];
}
