import { getBrand } from "@/lib/data";
import { OG_SIZE, renderMatchup } from "@/lib/og";
import { parsePair } from "@/lib/overlap";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Regional chain locations on a map of the US";

export default async function Image({ params }: { params: Promise<{ pair: string }> }) {
  const { pair } = await params;
  const only = getBrand(pair);
  if (only) return renderMatchup(only, null);
  const p = parsePair(pair);
  const a = p && getBrand(p[0]);
  const b = p && getBrand(p[1]);
  const [da, db] = ["wawa", "sheetz"].map((s) => getBrand(s)!);
  return renderMatchup(a || da, b || db);
}
