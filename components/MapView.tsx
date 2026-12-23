"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { LngLatBoundsLike, MapLayerMouseEvent } from "maplibre-gl";
import type { Overlap, Store, Territory } from "@/lib/overlap";
import { STYLE, setChainData, setupChainLayers } from "@/lib/mapLayers";

maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");

const US_BOUNDS: LngLatBoundsLike = [[-125, 24], [-66.5, 49.5]];
// Panning limit: loose enough for any screen shape, tight enough that you can't
// wander off to other continents. The zoom-out limit is set per screen size
// (see fitMinZoom) so the whole lower 48 always fits, and no more.
const MAX_BOUNDS: LngLatBoundsLike = [[-175, -5], [-25, 78]];

type Props = {
  a: Store[];
  b: Store[];
  /** where the two chains meet; the map opens on this area */
  meet: Store[];
  slugA: string;
  slugB: string | null;
  nameA: string;
  nameB: string;
  territory: Territory | null;
  closest: Overlap["closest"];
  focusClosest: number; // bump to fly to the closest pair
  /** extra padding (px) so framing ignores the floating panel */
  padLeft: number;
  padTop: number;
};

function boundsOf(stores: Store[]): LngLatBoundsLike | null {
  // Keep Alaska/Hawaii from zooming the map out to the Pacific unless they're all there is.
  const lower48 = stores.filter((s) => s[0] > -130 && s[1] < 50);
  const pts = lower48.length ? lower48 : stores;
  if (!pts.length) return null;
  let w = Infinity, so = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of pts) {
    w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y);
  }
  return [[w, so], [e, n]];
}

export default function MapView(props: Props) {
  const { a, b, territory, closest, focusClosest } = props;
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  // Padding that keeps chains out from under the floating card, shrunk if the
  // screen is too small for it (MapLibre can't fit bounds into negative space).
  const padding = () => {
    const { padLeft, padTop } = latest.current;
    const c = map.current?.getContainer();
    const w = c?.clientWidth ?? 800;
    const h = c?.clientHeight ?? 600;
    const left = Math.min(40 + padLeft, Math.max(10, w - 160));
    const top = Math.min(30 + padTop, Math.max(10, h - 160));
    return { top, right: 30, bottom: 30, left };
  };

  // Let people zoom out a bit past the whole lower 48 (about twice its width), but not to other continents.
  const fitMinZoom = () => {
    const m = map.current;
    if (!m) return;
    const cam = m.cameraForBounds(US_BOUNDS, { padding: padding() });
    if (cam?.zoom != null && Number.isFinite(cam.zoom)) m.setMinZoom(Math.max(0, cam.zoom - 1));
  };

  const frame = (animate: boolean) => {
    const m = map.current;
    if (!m) return;
    // Open where the chains meet; show everything if they don't, or for one chain.
    const { a, b, meet } = latest.current;
    const bb = boundsOf(meet.length ? meet : [...a, ...b]);
    if (bb) m.fitBounds(bb, { padding: padding(), maxZoom: 8, duration: animate ? 800 : 0 });
  };

  const sync = () => {
    const m = map.current;
    if (m && ready.current) setChainData(m, latest.current);
  };

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: STYLE,
      bounds: US_BOUNDS,
      fitBoundsOptions: { padding: 20 },
      maxBounds: MAX_BOUNDS,
      renderWorldCopies: false,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    m.on("load", () => {
      setupChainLayers(m);
      fitMinZoom();
      ready.current = true;
      sync();
      frame(false);
    });

    m.on("resize", fitMinZoom);

    m.on("click", "stores", (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const { nameA, nameB, slugA, slugB } = latest.current;
      const first = f.properties.side === "a";
      const name = first ? nameA : nameB;
      const place: string = f.properties.place ?? "";
      const at = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      const popup = new maplibregl.Popup({ closeButton: false, offset: 8 })
        .setLngLat(at)
        .setHTML(popupHtml(name, place, at, null))
        .addTo(m);
      // Addresses load on the first tap, so they never slow down the map itself.
      const slug = first ? slugA : slugB;
      if (slug)
        loadAddresses(slug)
          .then((all) => popup.isOpen() && popup.setHTML(popupHtml(name, place, at, all[f.properties.i] || null)))
          .catch(() => {}); // the city link still works
    });
    m.on("mouseenter", "stores", () => (m.getCanvas().style.cursor = "pointer"));
    m.on("mouseleave", "stores", () => (m.getCanvas().style.cursor = ""));

    return () => {
      ready.current = false;
      m.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fitMinZoom();
  }, [props.padLeft, props.padTop]); // eslint-disable-line react-hooks/exhaustive-deps

  // New chains: redraw and frame them.
  useEffect(() => {
    sync();
    if (ready.current) frame(true);
  }, [a, b]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    sync();
  }, [territory, closest]);

  useEffect(() => {
    const m = map.current;
    if (!focusClosest || !m || !closest) return;
    m.fitBounds(
      [
        [Math.min(closest.a[0], closest.b[0]), Math.min(closest.a[1], closest.b[1])],
        [Math.max(closest.a[0], closest.b[0]), Math.max(closest.a[1], closest.b[1])],
      ],
      { padding: { ...padding(), top: 120, right: 120 }, maxZoom: 13 },
    );
  }, [focusClosest]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" />
    </div>
  );
}

/** [street, ZIP] for each location, in the same order as the location file; 0 if unknown. */
type Address = [string, string];
const addresses = new Map<string, Promise<(Address | 0)[]>>();
function loadAddresses(slug: string) {
  let p = addresses.get(slug);
  if (!p) {
    p = fetch(`/data/addresses/${slug}.json`).then((r) => {
      if (!r.ok) throw new Error(`No addresses for ${slug}`);
      return r.json();
    });
    p.catch(() => addresses.delete(slug));
    addresses.set(slug, p);
  }
  return p;
}

/** Name plus address; the address opens the place in Google Maps. */
function popupHtml(name: string, place: string, [lon, lat]: [number, number], address: Address | null) {
  const cityLine = address?.[1] ? `${place} ${address[1]}` : place;
  const lines = address ? [address[0], cityLine] : [cityLine];
  // Without a full address, look for the chain right where the dot is.
  const url = address && (address[1] || place.includes(","))
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, ...lines].join(", "))}`
    : `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${lat.toFixed(5)},${lon.toFixed(5)},16z`;
  return `<strong>${escapeHtml(name)}</strong><br><a class="underline" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${lines
    .map(escapeHtml)
    .join("<br>")}</a>`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
