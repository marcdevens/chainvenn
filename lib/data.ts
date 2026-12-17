import brandsJson from "@/public/data/brands.json";
import metaJson from "@/public/data/meta.json";
import type { Brand } from "./overlap";

export const brands = brandsJson as unknown as Brand[];
export const meta = metaJson as { run_id: string; run_end: string | null; built: string; brands: number };

const bySlug = new Map(brands.map((b) => [b.slug, b]));
export const getBrand = (slug: string) => bySlug.get(slug);

export const DEFAULT_PAIR: [string, string] = ["wawa", "sheetz"];

/** Hand-picked matchups shown on every page. Only ones present in the data are kept. */
export const FEATURED: [string, string][] = (
  [
    ["wawa", "sheetz"],
    ["wawa", "buc-ees"],
    ["whataburger", "in-n-out-burger"],
    ["skyline-chili", "gold-star-chili"],
    ["quiktrip", "racetrac"],
    ["cook-out", "bojangles"],
    ["waffle-house", "huddle-house"],
    ["krystal", "white-castle"],
    ["stewarts-shops", "cumberland-farms"],
    ["culvers", "kwik-trip"],
  ] as [string, string][]
).filter(([a, b]) => bySlug.has(a) && bySlug.has(b));
