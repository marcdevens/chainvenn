import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Explorer from "@/components/Explorer";
import { brands, FEATURED, getBrand, meta } from "@/lib/data";
import { dataDate } from "@/lib/format";
import { parsePair, sharedStates } from "@/lib/overlap";

function resolve(pair: string) {
  const p = parsePair(pair);
  if (!p) return null;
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
      key={`${r.a.slug}-${r.b.slug}`}
      brands={brands}
      initial={[r.a.slug, r.b.slug]}
      featured={FEATURED}
      dataDate={dataDate(meta)}
    />
  );
}
