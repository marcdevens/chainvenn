import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import type { Overlap, Store, Territory } from "./overlap";

export const STYLE = "https://tiles.openfreemap.org/styles/positron";
export const C = { a: "#c8102e", b: "#1d5bbf", both: "#6a2c91", ink: "#1b2a4a" };

const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const fc = (g: GeoJSON.Geometry | null): GeoJSON.FeatureCollection =>
  g ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: g, properties: {} }] } : empty;

export type ChainData = {
  a: Store[];
  b: Store[];
  territory: Territory | null;
  closest: Overlap["closest"];
};

/** Atlas palette for the basemap: cool paper land, soft blue water, navy type. */
const BASE = {
  land: "#f7f9fa",
  outside: "#e8edf0", // land outside the US, faded behind the mask
  water: "#cfdde6",
  waterLine: "#bccfdb",
  waterText: "#6b8aa3",
  green: "#f1f5f2",
  state: "#b4c1cd",
  country: "#8e9db0",
  road: "#e6ebee",
  text: "#3b4a66",
  textMuted: "#7d8aa0",
  halo: "#f7f9fa",
};

/** Things that only add noise behind the chain territories. */
const HIDE = /poi|housenumber|highway-name|shield|aeroway|airport|railway|building|tunnel|bridge|pier|label_village|label_other|waterway_line_label/;

function set(m: MlMap, id: string, prop: string, value: unknown) {
  if (!m.getLayer(id)) return;
  try {
    if (prop.startsWith("visibility")) m.setLayoutProperty(id, "visibility", value as "none");
    else m.setPaintProperty(id, prop as Parameters<MlMap["setPaintProperty"]>[1], value as Parameters<MlMap["setPaintProperty"]>[2]);
  } catch {
    // Style changed upstream; leave that layer as it is.
  }
}

/** Recolor OpenFreeMap's Positron style to match ChainVenn. */
function restyleBasemap(m: MlMap) {
  for (const layer of m.getStyle().layers ?? []) {
    if (HIDE.test(layer.id)) set(m, layer.id, "visibility", "none");
  }
  set(m, "background", "background-color", BASE.land);
  for (const id of ["park", "landcover_wood", "landuse_residential"]) set(m, id, "fill-color", BASE.green);
  set(m, "water", "fill-color", BASE.water);
  set(m, "waterway", "line-color", BASE.waterLine);
  for (const id of ["highway_minor", "highway_path", "highway_major_inner", "highway_major_subtle", "highway_motorway_inner", "highway_motorway_subtle"]) {
    set(m, id, "line-color", BASE.road);
  }
  for (const id of ["highway_major_casing", "highway_motorway_casing"]) set(m, id, "line-color", BASE.road);
  set(m, "boundary_3", "line-color", BASE.state);
  set(m, "boundary_3", "line-dasharray", [3, 2]);
  set(m, "boundary_2", "line-color", BASE.country);
  set(m, "boundary_2", "line-width", 1.2);
  set(m, "boundary_disputed", "line-color", BASE.country);
  for (const id of ["water_name_point_label", "water_name_line_label"]) {
    set(m, id, "text-color", BASE.waterText);
    set(m, id, "text-halo-color", "rgba(0,0,0,0)");
  }
  set(m, "label_state", "text-color", BASE.textMuted);
  set(m, "label_state", "text-halo-color", BASE.halo);
  for (const id of ["label_town", "label_city", "label_city_capital"]) {
    set(m, id, "text-color", BASE.text);
    set(m, id, "text-halo-color", BASE.halo);
    set(m, id, "text-halo-width", 1.5);
  }
  for (const id of ["label_country_1", "label_country_2", "label_country_3"]) {
    set(m, id, "text-color", BASE.textMuted);
    set(m, id, "text-halo-color", BASE.outside);
  }
}

/** Quiet the basemap and add the territory, store and closest-pair layers. */
export function setupChainLayers(m: MlMap) {
  restyleBasemap(m);
  const firstLabel = m
    .getStyle()
    .layers?.find((l) => l.type === "symbol" && m.getLayoutProperty(l.id, "visibility") !== "none")?.id;
  for (const id of ["terr-a", "terr-b", "terr-both", "stores", "closest"]) {
    m.addSource(id, { type: "geojson", data: empty });
  }

  // Fade Canada, Mexico and everything else so the US reads as the page.
  m.addSource("us-mask", { type: "geojson", data: "/geo/us-mask.json" });
  m.addLayer({ id: "us-mask", type: "fill", source: "us-mask", paint: { "fill-color": BASE.outside, "fill-opacity": 0.85 } }, firstLabel);

  // Territories sit under place labels so city names stay readable.
  m.addLayer({ id: "terr-a-fill", type: "fill", source: "terr-a", paint: { "fill-color": C.a, "fill-opacity": 0.22 } }, firstLabel);
  m.addLayer({ id: "terr-b-fill", type: "fill", source: "terr-b", paint: { "fill-color": C.b, "fill-opacity": 0.22 } }, firstLabel);
  m.addLayer({ id: "terr-both-fill", type: "fill", source: "terr-both", paint: { "fill-color": C.both, "fill-opacity": 0.62 } }, firstLabel);
  m.addLayer({ id: "terr-a-line", type: "line", source: "terr-a", paint: { "line-color": C.a, "line-width": 2, "line-opacity": 0.9 } }, firstLabel);
  m.addLayer({ id: "terr-b-line", type: "line", source: "terr-b", paint: { "line-color": C.b, "line-width": 2, "line-opacity": 0.9 } }, firstLabel);

  m.addLayer({
    id: "closest-line",
    type: "line",
    source: "closest",
    paint: { "line-color": C.ink, "line-width": 2.5, "line-dasharray": [1, 1] },
  });
  // Store dots: faint hints at country scale, full dots once zoomed in.
  m.addLayer({
    id: "stores",
    type: "circle",
    source: "stores",
    paint: {
      "circle-color": ["match", ["get", "side"], "a", C.a, C.b],
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 1.2, 6, 3, 9, 5, 12, 7],
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0.35, 5.5, 1],
      "circle-stroke-color": "#fff",
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 4, 0, 6, 1.5],
    },
  });
}

export function setChainData(m: MlMap, { a, b, territory, closest }: ChainData) {
  (m.getSource("terr-a") as GeoJSONSource).setData(fc(territory?.a ?? null));
  (m.getSource("terr-b") as GeoJSONSource).setData(fc(territory?.b ?? null));
  (m.getSource("terr-both") as GeoJSONSource).setData(fc(territory?.both ?? null));
  const pt = (s: Store, side: string, i: number): GeoJSON.Feature => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [s[0], s[1]] },
    properties: { side, place: s[2], i },
  });
  (m.getSource("stores") as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: [...a.map((s, i) => pt(s, "a", i)), ...b.map((s, i) => pt(s, "b", i))],
  });
  (m.getSource("closest") as GeoJSONSource).setData(
    fc(closest ? { type: "LineString", coordinates: [closest.a.slice(0, 2), closest.b.slice(0, 2)] as number[][] } : null),
  );
}
