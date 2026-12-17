import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { geoAlbers, geoAlbersUsa, geoPath, type GeoProjection } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import statesAlbers from "us-atlas/states-albers-10m.json";
import states10m from "us-atlas/states-10m.json";
import { type Brand, type Store, computeOverlap, sharedStates } from "./overlap";

export const OG_SIZE = { width: 1200, height: 630 };

// us-atlas's "albers" files are pre-projected with this exact projection,
// so store points projected the same way line up with the state shapes.
const projection = geoAlbersUsa().scale(1300).translate([487.5, 305]);
const topo = statesAlbers as unknown as Topology<{ states: GeometryCollection; nation: GeometryCollection }>;
const path = geoPath();
const NATION = path(feature(topo, topo.objects.nation)) ?? "";
const BORDERS = path(mesh(topo, topo.objects.states, (a, b) => a !== b)) ?? "";

// Unprojected shapes, for previews zoomed in on one region.
const geo = states10m as unknown as Topology<{ states: GeometryCollection; nation: GeometryCollection }>;
const geoNation = feature(geo, geo.objects.nation);
const geoBorders = mesh(geo, geo.objects.states, (a, b) => a !== b);

const MAP_W = 740;
const MAP_H = 463;
// Zoomed views wider than this many degrees of longitude just use the whole-US map.
const MAX_ZOOM_SPAN = 28;

/** A projection framing where the two chains meet, or null when the whole US reads better. */
function regionProjection(points: Store[]): GeoProjection | null {
  if (!points.length) return null;
  let [w, e, s, n] = [180, -180, 90, -90];
  for (const [lon, lat] of points) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  // Pad the overlap so some of each chain's own ground shows around it.
  const padX = Math.max(1.2, (e - w) * 0.35);
  const padY = Math.max(0.8, (n - s) * 0.35);
  [w, e, s, n] = [w - padX, e + padX, s - padY, n + padY];
  if (e - w > MAX_ZOOM_SPAN) return null;
  const corners = { type: "MultiPoint" as const, coordinates: [[w, s], [w, n], [e, s], [e, n]] };
  return geoAlbers()
    .rotate([-(w + e) / 2, 0])
    .center([0, (s + n) / 2])
    .fitExtent([[12, 12], [MAP_W - 12, MAP_H - 12]], corners);
}

const root = process.cwd();
const font = (w: number) => readFile(join(root, `node_modules/@fontsource/overpass/files/overpass-latin-${w}-normal.woff`));
const stores = async (slug: string): Promise<Store[]> =>
  JSON.parse(await readFile(join(root, "public/data/brands", `${slug}.json`), "utf8"));

function dots(
  proj: GeoProjection,
  r: number,
  list: Store[],
  color: string,
  keep: (i: number) => boolean,
  opacity: number,
) {
  const out: React.ReactNode[] = [];
  list.forEach((s, i) => {
    if (!keep(i)) return;
    const p = proj([s[0], s[1]]);
    if (p) out.push(<circle key={`${color}${i}`} cx={p[0]} cy={p[1]} r={r} fill={color} fillOpacity={opacity} />);
  });
  return out;
}

// Same rule as the live map's default: 25-mile territories that touch.
const NEAR_MI = 50;
const ZOOMED_NEAR_MI = 10;

/** The link preview: both chains' footprints on a US map, with the matchup name. */
// Title size that keeps the longest word of a chain's name inside the 370px column.
function nameSize(name: string) {
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length));
  return Math.min(name.length > 14 ? 52 : 66, Math.floor(370 / (0.62 * longest)));
}

export async function renderMatchup(a: Brand, b: Brand) {
  const [sa, sb, f800, f400] = await Promise.all([stores(a.slug), stores(b.slug), font(900), font(400)]);
  const shared = sharedStates(a, b).length;
  const { aDist, bDist } = computeOverlap(sa, sb);

  const overlap = [...sa.filter((_, i) => aDist[i] <= NEAR_MI), ...sb.filter((_, i) => bDist[i] <= NEAR_MI)];
  const region = regionProjection(overlap);
  const proj = region ?? projection;
  const r = region ? 7 : 11;
  // Zoomed in, a tighter rule keeps the purple to where the chains really mix.
  const nearMi = region ? ZOOMED_NEAR_MI : NEAR_MI;
  const alone = (d: Float64Array) => (i: number) => d[i] > nearMi;
  const near = (d: Float64Array) => (i: number) => d[i] <= nearMi;
  const regionPath = region ? geoPath(region) : null;
  const map = region
    ? {
        viewBox: `0 0 ${MAP_W} ${MAP_H}`,
        nation: regionPath!(geoNation) ?? "",
        borders: regionPath!(geoBorders) ?? "",
      }
    : { viewBox: "0 0 975 610", nation: NATION, borders: BORDERS };
  const caption = shared
    ? `Both in ${shared} state${shared === 1 ? "" : "s"}`
    : "Never in the same state";

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: "#eef2f4", fontFamily: "Overpass", color: "#1b2a4a" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 430, padding: "56px 0 56px 60px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 34, fontWeight: 900 }}>
            <svg width="52" height="36" viewBox="0 0 26 18">
              <circle cx="9" cy="9" r="8" fill="#c8102e" fillOpacity="0.85" />
              <circle cx="17" cy="9" r="8" fill="#1d5bbf" fillOpacity="0.85" />
              <path d="M13 2.1a8 8 0 0 1 0 13.8 8 8 0 0 1 0-13.8z" fill="#6a2c91" />
            </svg>
            ChainVenn
          </div>
          <div style={{ display: "flex", flexDirection: "column", fontWeight: 900, lineHeight: 1.02 }}>
            <span style={{ fontSize: nameSize(a.name), color: "#c8102e" }}>{a.name}</span>
            <span style={{ fontSize: 30, color: "#5b6b85", margin: "10px 0" }}>vs.</span>
            <span style={{ fontSize: nameSize(b.name), color: "#1d5bbf" }}>{b.name}</span>
          </div>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 400, color: "#5b6b85" }}>{caption}</div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center", paddingRight: 30 }}>
          <div
            style={{
              display: "flex",
              borderRadius: region ? 18 : 0,
              border: region ? "2px solid #cfd8e0" : "none",
              background: region ? "#e4ebf0" : "transparent",
              overflow: "hidden",
            }}
          >
          <svg width={MAP_W} height={MAP_H} viewBox={map.viewBox}>
            <path d={map.nation} fill={region ? "#ffffff" : "#f7f9fa"} stroke="#8e9db0" strokeWidth={1.5} />
            <path d={map.borders} fill="none" stroke="#c9d3dc" strokeWidth={1} strokeDasharray={region ? "4 3" : undefined} />
            {dots(proj, r, sa, "#c8102e", alone(aDist), 0.3)}
            {dots(proj, r, sb, "#1d5bbf", alone(bDist), 0.3)}
            {dots(proj, r, sa, "#6a2c91", near(aDist), 0.32)}
            {dots(proj, r, sb, "#6a2c91", near(bDist), 0.32)}
          </svg>
          </div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: "Overpass", data: f800, weight: 900, style: "normal" },
        { name: "Overpass", data: f400, weight: 400, style: "normal" },
      ],
    },
  );
}
