import { latLngToCell, cellToBoundary } from "h3-js";

export type Brand = {
  slug: string;
  name: string;
  count: number;
  states: Record<string, number>;
  wikidata: string | null;
};

/** [lon, lat, "City, ST"] */
export type Store = [number, number, string];

export const HEX_RES = 4; // ~25 miles across

const R_MI = 3958.8;
const toRad = Math.PI / 180;

export function miles(a: Store, b: Store): number {
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** For each store in `from`, the distance (mi) and index of the nearest store in `to`. */
function nearest(from: Store[], to: Store[]): { d: Float64Array; idx: Int32Array } {
  const d = new Float64Array(from.length).fill(Infinity);
  const idx = new Int32Array(from.length).fill(-1);
  if (!to.length) return { d, idx };
  // Bucket `to` by 1-degree cells, then search outward ring by ring.
  const grid = new Map<string, number[]>();
  to.forEach((s, i) => {
    const k = `${Math.floor(s[0])},${Math.floor(s[1])}`;
    const arr = grid.get(k);
    if (arr) arr.push(i);
    else grid.set(k, [i]);
  });
  from.forEach((s, i) => {
    const cx = Math.floor(s[0]);
    const cy = Math.floor(s[1]);
    const visit = (x: number, y: number) => {
      const cell = grid.get(`${x},${y}`);
      if (!cell) return;
      for (const j of cell) {
        const m = miles(s, to[j]);
        if (m < d[i]) {
          d[i] = m;
          idx[i] = j;
        }
      }
    };
    for (let r = 0; r < 120; r++) {
      if (r === 0) visit(cx, cy);
      else {
        for (let x = cx - r; x <= cx + r; x++) {
          visit(x, cy - r);
          visit(x, cy + r);
        }
        for (let y = cy - r + 1; y <= cy + r - 1; y++) {
          visit(cx - r, y);
          visit(cx + r, y);
        }
      }
      // Any store beyond ring r is at least r degrees of latitude (~69 mi)
      // away, scaled down for longitude; stop once that bound beats our best.
      const minPossible = r * 69 * Math.cos(Math.min(70, Math.abs(s[1]) + r) * toRad);
      if (d[i] < minPossible) break;
    }
  });
  return { d, idx };
}

export type HexFeature = GeoJSON.Feature<GeoJSON.Polygon, { kind: "a" | "b" | "both"; a: number; b: number }>;

export type Overlap = {
  aNear: number; // A stores with a B store within radius
  bNear: number;
  closest: { a: Store; b: Store; miles: number } | null;
  hexes: GeoJSON.FeatureCollection<GeoJSON.Polygon, HexFeature["properties"]>;
  sharedHexes: number;
  /** distances from each A store to its nearest B, for the radius slider */
  aDist: Float64Array;
  bDist: Float64Array;
};

export function computeOverlap(a: Store[], b: Store[]): Omit<Overlap, "aNear" | "bNear"> {
  const na = nearest(a, b);
  const nb = nearest(b, a);

  let closest: Overlap["closest"] = null;
  na.d.forEach((m, i) => {
    if (na.idx[i] >= 0 && (!closest || m < closest.miles)) closest = { a: a[i], b: b[na.idx[i]], miles: m };
  });

  const cells = new Map<string, { a: number; b: number }>();
  for (const s of a) {
    const c = latLngToCell(s[1], s[0], HEX_RES);
    const v = cells.get(c) ?? { a: 0, b: 0 };
    v.a++;
    cells.set(c, v);
  }
  for (const s of b) {
    const c = latLngToCell(s[1], s[0], HEX_RES);
    const v = cells.get(c) ?? { a: 0, b: 0 };
    v.b++;
    cells.set(c, v);
  }
  let sharedHexes = 0;
  const features: HexFeature[] = [];
  for (const [c, v] of cells) {
    const kind = v.a && v.b ? "both" : v.a ? "a" : "b";
    if (kind === "both") sharedHexes++;
    const ring = cellToBoundary(c, true);
    ring.push(ring[0]);
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [ring] },
      properties: { kind, a: v.a, b: v.b },
    });
  }

  return {
    closest,
    hexes: { type: "FeatureCollection", features },
    sharedHexes,
    aDist: na.d,
    bDist: nb.d,
  };
}

export function countWithin(dist: Float64Array, radius: number): number {
  let n = 0;
  for (const m of dist) if (m <= radius) n++;
  return n;
}

export function sharedStates(a: Brand, b: Brand): string[] {
  return Object.keys(a.states)
    .filter((s) => s in b.states)
    .sort((x, y) => a.states[y] + b.states[y] - (a.states[x] + b.states[x]));
}

export function pairSlug(a: string, b: string) {
  return `${a}-vs-${b}`;
}

export function parsePair(pair: string): [string, string] | null {
  const i = pair.indexOf("-vs-");
  if (i <= 0) return null;
  return [pair.slice(0, i), pair.slice(i + 4)];
}

export const fmt = (n: number) => n.toLocaleString("en-US");
