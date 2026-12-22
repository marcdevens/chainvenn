import {
  latLngToCell,
  gridDisk,
  cellsToMultiPolygon,
  getHexagonEdgeLengthAvg,
  getHexagonAreaAvg,
  UNITS,
} from "h3-js";

export type Brand = {
  slug: string;
  name: string;
  count: number;
  states: Record<string, number>;
  category: string;
  wikidata: string | null;
};

/** [lon, lat, "City, ST"] */
export type Store = [number, number, string];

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

export type Territory = {
  a: GeoJSON.MultiPolygon;
  b: GeoJSON.MultiPolygon;
  both: GeoJSON.MultiPolygon;
  sharedSqMi: number;
};

export type Overlap = {
  closest: { a: Store; b: Store; miles: number } | null;
  /** distance from each A store to its nearest B (and vice versa), for the reach slider */
  aDist: Float64Array;
  bDist: Float64Array;
};

export function computeOverlap(a: Store[], b: Store[]): Overlap {
  const na = nearest(a, b);
  const nb = nearest(b, a);
  let closest: Overlap["closest"] = null;
  na.d.forEach((m, i) => {
    if (na.idx[i] >= 0 && (!closest || m < closest.miles)) closest = { a: a[i], b: b[na.idx[i]], miles: m };
  });
  return { closest, aDist: na.d, bDist: nb.d };
}

/**
 * Each chain's territory: everywhere within `reach` miles of one of its
 * stores, built from H3 hexagons so the union and intersection are cheap.
 * Finer hexagons for small reaches, coarser for large ones.
 */
function resFor(reach: number) {
  return reach <= 10 ? 6 : reach <= 30 ? 5 : 4;
}

function cover(stores: Store[], reach: number, res: number): Set<string> {
  const spacing = getHexagonEdgeLengthAvg(res, UNITS.km) * Math.sqrt(3) * 0.621371; // miles between centers
  const k = Math.max(1, Math.round(reach / spacing));
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const s of stores) {
    const c = latLngToCell(s[1], s[0], res);
    if (seen.has(c)) continue;
    seen.add(c);
    for (const n of gridDisk(c, k)) out.add(n);
  }
  return out;
}

const toMulti = (cells: Iterable<string>): GeoJSON.MultiPolygon => ({
  type: "MultiPolygon",
  coordinates: cellsToMultiPolygon([...cells], true) as unknown as GeoJSON.Position[][][],
});

export function computeTerritory(a: Store[], b: Store[], reach: number): Territory {
  const res = resFor(reach);
  const ca = cover(a, reach, res);
  const cb = cover(b, reach, res);
  const both: string[] = [];
  for (const c of ca) if (cb.has(c)) both.push(c);
  const cellSqMi = getHexagonAreaAvg(res, UNITS.km2) * 0.386102;
  return { a: toMulti(ca), b: toMulti(cb), both: toMulti(both), sharedSqMi: both.length * cellSqMi };
}

export function countWithin(dist: Float64Array, radius: number): number {
  let n = 0;
  for (const m of dist) if (m <= radius) n++;
  return n;
}

/** Two default 25-mile territories touch when their locations are this close. */
const MEET_MI = 50;

/** The locations of both chains where they meet: each one near the other chain. Empty if they never do. */
export function meetingArea(a: Store[], b: Store[], o: Overlap): Store[] {
  return [...a.filter((_, i) => o.aDist[i] <= MEET_MI), ...b.filter((_, i) => o.bDist[i] <= MEET_MI)];
}

export function sharedStates(a: Brand, b: Brand): string[] {
  return Object.keys(a.states)
    .filter((s) => s in b.states)
    .sort((x, y) => a.states[y] + b.states[y] - (a.states[x] + b.states[x]));
}

/** "13 states", "13 states and DC" */
export function statesLabel(b: Brand): string {
  const n = Object.keys(b.states).filter((s) => s !== "DC").length;
  return `${n} state${n === 1 ? "" : "s"}${"DC" in b.states ? " and DC" : ""}`;
}

/** The path for a matchup, or for one chain on its own. */
export function pairSlug(a: string, b: string | null) {
  return b ? `${a}-vs-${b}` : a;
}

export function parsePair(pair: string): [string, string] | null {
  const i = pair.indexOf("-vs-");
  if (i <= 0) return null;
  return [pair.slice(0, i), pair.slice(i + 4)];
}

export const fmt = (n: number) => n.toLocaleString("en-US");
