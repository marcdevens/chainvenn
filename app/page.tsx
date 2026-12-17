import Explorer from "@/components/Explorer";
import { brands, DEFAULT_PAIR, FEATURED, meta } from "@/lib/data";
import { dataDate } from "@/lib/format";

export default function Home() {
  return <Explorer brands={brands} initial={DEFAULT_PAIR} featured={FEATURED} dataDate={dataDate(meta)} />;
}
