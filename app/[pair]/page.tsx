import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Explorer from "@/components/Explorer";
import { brands, FEATURED, getBrand, meta } from "@/lib/data";
import { dataDate } from "@/lib/format";
import { type Brand, fmt, pairSlug, parsePair, sharedStates, statesLabel } from "@/lib/overlap";

/** "wawa-vs-sheetz" is a matchup; "wawa" is one chain on its own. */
function resolve(pair: string): { a: Brand; b: Brand | null } | null {
  const p = parsePair(pair);
  if (!p) {
    const only = getBrand(pair);
    return only ? { a: only, b: null } : null;
  }
  const a = getBrand(p[0]);
  const b = getBrand(p[1]);
  return a && b && a.slug !== b.slug ? { a, b } : null;
}

export function generateStaticParams() {
  return FEATURED.map(([a, b]) => ({ pair: `${a}-vs-${b}` }));
}

export async function generateMetadata({ params }: PageProps<"/[pair]">): Promise<Metadata> {
  const r = resolve((await params).pair);
  if (!r) return {};
  if (!r.b) {
    const title = `${r.a.name} locations map | ChainVenn`;
    const description = `See all ${fmt(r.a.count)} ${r.a.name} locations in ${statesLabel(r.a)} on one map, and which chains share its territory.`;
    return { title, description, openGraph: { title, description } };
  }
  const shared = sharedStates(r.a, r.b);
  const title = `${r.a.name} vs. ${r.b.name}: where they overlap | ChainVenn`;
  const description = shared.length
    ? `${r.a.name} and ${r.b.name} both have locations in ${shared.length} state${shared.length === 1 ? "" : "s"}. See on a map exactly where they share territory.`
    : `${r.a.name} and ${r.b.name} never share a state. See both footprints on one map.`;
  return { title, description, openGraph: { title, description } };
}

export default async function PairPage({ params }: PageProps<"/[pair]">) {
  const r = resolve((await params).pair);
  if (!r) notFound();
  return (
    <Explorer
      key={pairSlug(r.a.slug, r.b?.slug ?? null)}
      brands={brands}
      initial={[r.a.slug, r.b?.slug ?? null]}
      featured={FEATURED}
      dataDate={dataDate(meta)}
    />
  );
}
