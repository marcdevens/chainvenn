import { DEFAULT_PAIR, getBrand } from "@/lib/data";
import { OG_SIZE, renderMatchup } from "@/lib/og";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Wawa and Sheetz locations on a map of the US";

export default async function Image() {
  return renderMatchup(getBrand(DEFAULT_PAIR[0])!, getBrand(DEFAULT_PAIR[1])!);
}
