import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { geoAlbersUsa, geoPath } from "d3-geo";
import { mesh } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import statesAlbers from "us-atlas/states-albers-10m.json";
import { type Brand, type Store, computeOverlap, fmt, sharedStates, statesLabel } from "./overlap";

export const OG_SIZE = { width: 1200, height: 630 };

// us-atlas's "albers" files are pre-projected with this exact projection,
// so store points projected the same way line up with the state shapes.
const projection = geoAlbersUsa().scale(1300).translate([487.5, 305]);
const topo = statesAlbers as unknown as Topology<{ states: GeometryCollection; nation: GeometryCollection }>;
const path = geoPath();
const NATION = path(mesh(topo, topo.objects.nation)) ?? "";
const BORDERS = path(mesh(topo, topo.objects.states, (a, b) => a !== b)) ?? "";

const root = process.cwd();
const font = (w: number) => readFile(join(root, `node_modules/@fontsource/overpass/files/overpass-latin-${w}-normal.woff`));
const stores = async (slug: string): Promise<Store[]> =>
  JSON.parse(await readFile(join(root, "public/data/brands", `${slug}.json`), "utf8"));

function dots(list: Store[], color: string, keep: (i: number) => boolean, opacity: number) {
  const out: React.ReactNode[] = [];
  list.forEach((s, i) => {
    if (!keep(i)) return;
    const p = projection([s[0], s[1]]);
    if (p) out.push(<circle key={`${color}${i}`} cx={p[0]} cy={p[1]} r={11} fill={color} fillOpacity={opacity} />);
  });
  return out;
}

// Same rule as the live map's default: 25-mile territories that touch.
const NEAR_MI = 50;

// Title size that keeps the longest word of a chain's name inside the 370px column.
function nameSize(name: string) {
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length));
  return Math.min(name.length > 14 ? 52 : 66, Math.floor(370 / (0.62 * longest)));
}

/** The link preview: one or two chains' footprints on a US map, with their names. */
export async function renderMatchup(a: Brand, b: Brand | null) {
  const [sa, sb, f800, f400] = await Promise.all([stores(a.slug), b ? stores(b.slug) : [], font(900), font(400)]);
  const shared = b ? sharedStates(a, b).length : 0;
  const { aDist, bDist } = computeOverlap(sa, sb);
  const alone = (d: Float64Array) => (i: number) => d[i] > NEAR_MI;
  const near = (d: Float64Array) => (i: number) => d[i] <= NEAR_MI;
  const caption = !b
    ? `${fmt(a.count)} locations in ${statesLabel(a)}`
    : shared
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
            {b && <span style={{ fontSize: 30, color: "#5b6b85", margin: "10px 0" }}>vs.</span>}
            {b && <span style={{ fontSize: nameSize(b.name), color: "#1d5bbf" }}>{b.name}</span>}
          </div>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 400, color: "#5b6b85" }}>{caption}</div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center", paddingRight: 30 }}>
          <svg width="740" height="463" viewBox="0 0 975 610">
            <path d={NATION} fill="#f7f9fa" stroke="#8e9db0" strokeWidth={1.5} />
            <path d={BORDERS} fill="none" stroke="#c9d3dc" strokeWidth={1} />
            {dots(sa, "#c8102e", alone(aDist), 0.3)}
            {dots(sb, "#1d5bbf", alone(bDist), 0.3)}
            {dots(sa, "#6a2c91", near(aDist), 0.32)}
            {dots(sb, "#6a2c91", near(bDist), 0.32)}
          </svg>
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
