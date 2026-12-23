"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { track } from "@vercel/analytics";
import Link from "next/link";
import BrandPicker from "./BrandPicker";
import matches from "@/lib/matches.json";
import {
  type Brand,
  type Store,
  computeOverlap,
  computeTerritory,
  fmt,
  meetingArea,
  pairSlug,
  sharedStates,
  statesLabel,
} from "@/lib/overlap";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 bg-[#e9edf0]" />,
});

type Props = {
  brands: Brand[];
  /** The second chain is null when one chain is shown on its own. */
  initial: [string, string | null];
  featured: [string, string][];
  dataDate: string;
};

const cache = new Map<string, Promise<Store[]>>();
function loadStores(slug: string) {
  let p = cache.get(slug);
  if (!p) {
    p = fetch(`/data/brands/${slug}.json`).then((r) => {
      if (!r.ok) throw new Error(`Couldn’t load locations for ${slug}`);
      return r.json();
    });
    p.catch(() => cache.delete(slug));
    cache.set(slug, p);
  }
  return p;
}

const REACH = [5, 10, 25, 50, 100];

/** Shorter names for the rivalry buttons: "Whataburger vs. In-N-Out", not "... In-N-Out Burger". */
const short = (name = "") =>
  name.replace(/ (Burger|Chili|Shops|Farms|General Store|Coffee|Restaurant)$/, "");

export default function Explorer({ brands, initial, featured, dataDate }: Props) {
  const bySlug = useMemo(() => new Map(brands.map((b) => [b.slug, b])), [brands]);
  const [slugA, setSlugA] = useState(initial[0]);
  const [slugB, setSlugB] = useState(initial[1]);
  const [stores, setStores] = useState<{ key: string; a: Store[]; b: Store[] } | null>(null);
  const [failed, setFailed] = useState<{ key: string; msg: string } | null>(null);
  const [reachIdx, setReachIdx] = useState(2);
  const [focus, setFocus] = useState(0);
  // Phones only: the details are always shown beside the map on desktop.
  const [more, setMore] = useState(false);
  const [pad, setPad] = useState({ left: 0, top: 0 });
  const card = useRef<HTMLDivElement>(null);
  const reach = REACH[reachIdx];

  const A = bySlug.get(slugA);
  const B = slugB ? bySlug.get(slugB) : undefined;
  const key = `${slugA}|${slugB ?? ""}`;

  // Hand-picked, closest match first (see lib/matches.json).
  const suggested = useMemo(
    () => ((matches as Record<string, string[]>)[slugA] ?? []).filter((s) => bySlug.has(s)),
    [slugA, bySlug],
  );

  const clearA = () => {
    if (!slugB) return;
    setSlugA(slugB);
    setSlugB(null);
  };

  useEffect(() => {
    let live = true;
    Promise.all([loadStores(slugA), slugB ? loadStores(slugB) : []])
      .then(([a, b]) => live && setStores({ key, a, b }))
      .catch((e) => live && setFailed({ key, msg: e.message }));
    const url = `/${pairSlug(slugA, slugB)}`;
    if (window.location.pathname !== url) {
      window.history.replaceState(null, "", url);
      // Matchups change the URL without a page load, so count them as their own event.
      if (slugB) track("Compare", { pair: pairSlug(slugA, slugB) });
      else track("Single chain", { chain: slugA });
    }
    if (A && B) document.title = `${A.name} vs. ${B.name}: where they overlap | ChainVenn`;
    else if (A) document.title = `${A.name} locations map | ChainVenn`;
    return () => {
      live = false;
    };
  }, [slugA, slugB]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tell the map how much of it the card covers, so it frames chains in the open area.
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const wide = window.innerWidth >= 1024;
      setPad(wide ? { left: r.right, top: 0 } : { left: 0, top: Math.min(r.bottom, window.innerHeight * 0.45) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ready = stores?.key === key;
  const error = failed?.key === key ? failed.msg : null;
  const overlap = useMemo(() => (stores ? computeOverlap(stores.a, stores.b) : null), [stores]);
  const meet = useMemo(() => (stores && overlap ? meetingArea(stores.a, stores.b, overlap) : []), [stores, overlap]);
  const territory = useMemo(() => (stores ? computeTerritory(stores.a, stores.b, reach) : null), [stores, reach]);
  const states = A && B ? sharedStates(A, B) : [];
  const closest = overlap?.closest ?? null;

  const nameA = A?.name ?? "Chain A";
  const nameB = B?.name ?? "Chain B";

  return (
    <div className="fixed inset-0 overflow-hidden">
      <section aria-label={slugB ? `Map of ${nameA} and ${nameB} territories` : `Map of ${nameA} territory`} className="absolute inset-0">
        <MapView
          a={ready ? stores!.a : []}
          b={ready ? stores!.b : []}
          meet={ready ? meet : []}
          slugA={slugA}
          slugB={slugB}
          nameA={nameA}
          nameB={nameB}
          territory={ready ? territory : null}
          closest={ready ? closest : null}
          focusClosest={focus}
          padLeft={pad.left}
          padTop={pad.top}
        />
      </section>

      {(!ready || error) && (
        <div
          role={error ? "alert" : "status"}
          className="absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-full bg-white px-4 py-1.5 text-sm shadow-md lg:left-[calc(50%+210px)]"
        >
          {error ? `${error}. Check your connection and pick the chain again.` : "Loading locations…"}
        </div>
      )}

      <div
        ref={card}
        className="absolute inset-x-2 top-2 z-20 flex max-h-[calc(100dvh-1rem)] flex-col rounded-xl bg-paper/95 shadow-[0_6px_30px_rgba(27,42,74,0.25)] backdrop-blur lg:inset-x-auto lg:top-3 lg:left-3 lg:h-[calc(100dvh-1.5rem)] lg:max-h-none lg:w-[400px]"
      >
        {/* Controls don't scroll, so the chain dropdowns can hang below the card. */}
        <div className="shrink-0 px-3 pt-2.5 pb-3 lg:px-4 lg:pt-3 lg:pb-2">
          <div className="flex items-center justify-between gap-3">
            <Link href="/" className="inline-flex items-center gap-2 text-lg font-black tracking-tight">
              <svg width="26" height="18" viewBox="0 0 26 18" aria-hidden>
                <circle cx="9" cy="9" r="8" fill="var(--a)" fillOpacity=".85" />
                <circle cx="17" cy="9" r="8" fill="var(--b)" fillOpacity=".85" />
                <path d="M13 2.1a8 8 0 0 1 0 13.8 8 8 0 0 1 0-13.8z" fill="var(--both)" />
              </svg>
              ChainVenn
            </Link>
            <h1 className="hidden text-sm text-muted sm:block">Where regional chains overlap</h1>
          </div>

          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 lg:mt-2.5 lg:block">
            <BrandPicker brands={brands} value={A} exclude={slugB ?? undefined} side="a" label="First chain" onChange={setSlugA} onClear={slugB ? clearA : undefined} />
            <div className="relative z-10 flex items-center gap-3 lg:-my-2 lg:justify-center">
              
              <button
                type="button"
                disabled={!slugB}
                onClick={() => {
                  if (!slugB) return;
                  setSlugA(slugB);
                  setSlugB(slugA);
                }}
                className="rounded-full border border-rule bg-white px-2 py-0.5 text-sm font-semibold text-muted enabled:hover:text-ink lg:px-2.5 lg:py-0 lg:text-xs lg:leading-5"
                aria-label="Swap the two chains"
              >
                vs.{slugB && <span className="hidden lg:inline"> ⇅</span>}
              </button>
              
            </div>
            <BrandPicker brands={brands} value={B} exclude={slugA} side="b" label="Second chain" onChange={setSlugB} onClear={() => setSlugB(null)} suggested={suggested} />
          </div>

          {/* Phones hide the details, so the suggested matchups take the rivalries' place here. */}
          {!slugB && suggested.length > 0 && (
            <div className="-mx-3 mt-2 lg:hidden">
              <ul aria-label={`Chains to compare with ${nameA}`} className="flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
                <li className="shrink-0 self-center text-sm font-semibold text-muted">Compare with</li>
                {suggested.map((s) => (
                  <li key={s} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => setSlugB(s)}
                      className="rounded-full border border-rule bg-white px-2.5 py-0.5 text-sm whitespace-nowrap hover:border-ink"
                    >
                      {short(bySlug.get(s)?.name)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <nav aria-label="Popular rivalries" className={`-mx-3 mt-2 lg:-mx-4 ${slugB || !suggested.length ? "" : "hidden lg:block"}`}>
            <ul className="flex gap-1.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] lg:px-4">
              <li className="shrink-0 self-center text-sm font-semibold text-muted">Try</li>
              {featured.map(([fa, fb]) => {
                const active = fa === slugA && fb === slugB;
                return (
                  <li key={`${fa}-${fb}`} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSlugA(fa);
                        setSlugB(fb);
                      }}
                      aria-pressed={active}
                      className={`rounded-full border px-2.5 py-0.5 text-sm whitespace-nowrap ${
                        active ? "border-ink bg-ink text-white" : "border-rule bg-white hover:border-ink"
                      }`}
                    >
                      {short(bySlug.get(fa)?.name)} vs. {short(bySlug.get(fb)?.name)}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-2">
            <label htmlFor="reach" className="flex items-baseline justify-between text-sm font-semibold">
              Territory around each location
              <span className="text-base font-black text-both">{reach} mi</span>
            </label>
            <input
              id="reach"
              type="range"
              min={0}
              max={REACH.length - 1}
              step={1}
              value={reachIdx}
              onChange={(e) => setReachIdx(Number(e.target.value))}
              className="mt-1 w-full"
              aria-valuetext={`${reach} miles`}
            />
          </div>

          <button
            type="button"
            onClick={() => setMore((m) => !m)}
            aria-expanded={more}
            className="mt-2 w-full rounded-md border border-rule bg-white py-1 text-sm font-semibold lg:hidden"
          >
            {more ? "Hide details" : slugB ? "Closest pair, states and more" : "Locations by state"}
          </button>

        </div>

        <div
          className={`${
            more ? "block" : "hidden"
          } min-h-0 space-y-6 overflow-y-auto border-t border-rule px-3 pt-4 pb-4 lg:flex lg:flex-1 lg:flex-col lg:space-y-3 lg:px-4 lg:pt-2.5 lg:pb-2.5`}
        >
            {slugB && !ready && !error && (
              // Same shape as the closest-pair block, so nothing shifts when the data arrives.
              <div aria-hidden className="animate-pulse">
                <div className="h-4 w-24 rounded bg-rule lg:h-3.5" />
                <div className="mt-2 h-3.5 w-full rounded bg-rule" />
                <div className="mt-1.5 h-3.5 w-2/5 rounded bg-rule" />
                <div className="mt-2 h-7 w-full rounded-md bg-rule lg:mt-1.5" />
              </div>
            )}
            {!slugB && suggested.length > 0 && (
              <div className="hidden lg:block">
                <h2 className="text-sm font-black">{suggested.length === 1 ? "Closest match" : "Closest matches"}</h2>
                <ul className="mt-1.5 space-y-1">
                  {suggested.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        onClick={() => setSlugB(s)}
                        className="flex w-full items-center justify-between gap-3 rounded-md border border-rule bg-white px-2.5 py-1 text-left text-sm hover:border-ink"
                      >
                        <span className="min-w-0 truncate font-semibold">{bySlug.get(s)!.name}</span>
                        <span className="shrink-0 font-semibold text-both">Compare</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {slugB && ready && (
              <div>
                <h2 className="font-black lg:text-sm">Closest pair</h2>
                {closest ? (
                  <>
                    <p className="mt-1 text-sm leading-snug lg:mt-0.5">
                      <span className="font-black text-both">
                        {closest.miles < 0.1 ? "Next door" : `${closest.miles.toFixed(1)} mi apart`}
                      </span>
                      : the {nameA} in <span className="text-ca">{closest.a[2]}</span> and the {nameB} in{" "}
                      <span className="text-cb">{closest.b[2]}</span>.
                    </p>
                      <button
                        type="button"
                        onClick={() => {
                          // On phones the details cover the map, so fold them away first and let
                          // the map frame the pair in the space that frees up.
                          if (window.matchMedia("(min-width: 1024px)").matches) {
                            setFocus((f) => f + 1);
                          } else {
                            setMore(false);
                            setTimeout(() => setFocus((f) => f + 1), 60);
                          }
                        }}
                        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-rule bg-white py-1 text-sm font-semibold hover:border-ink lg:mt-1.5 lg:py-0.5"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                          <circle cx="11" cy="11" r="7" />
                          <path d="M21 21l-4.5-4.5M8 11h6M11 8v6" />
                        </svg>
                        Zoom to closest pair
                      </button>
                  </>
                ) : (
                  <p className="mt-1 text-sm text-muted">One of these chains has no locations in the data yet.</p>
                )}
              </div>
            )}

            {!slugB && A && (
              <div>
                <h2 className="font-black lg:text-sm">Locations by state</h2>
                <p className="mt-0.5 text-sm text-muted">
                  {fmt(A.count)} in {statesLabel(A)}
                </p>
                <table className="mt-1 w-full text-sm">
                  <thead className="sr-only">
                    <tr>
                      <th>State</th>
                      <th>{nameA} locations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(A.states)
                      .sort((x, y) => y[1] - x[1])
                      .map(([s, n]) => (
                        <tr key={s} className="border-t border-rule">
                          <td className="py-1 font-semibold lg:py-0.5">{s}</td>
                          <td className="py-1 text-right lg:py-0.5">{fmt(n)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            {slugB && (
            <div>
              <h2 className="font-black lg:text-sm">States with both</h2>
              {states.length ? (
                <table className="mt-1 w-full text-sm lg:mt-0.5">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-1 lg:py-0.5 font-semibold">State</th>
                      <th className="py-1 lg:py-0.5 text-right font-semibold text-ca">{nameA}</th>
                      <th className="py-1 lg:py-0.5 text-right font-semibold text-cb">{nameB}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {states.map((s) => (
                      <tr key={s} className="border-t border-rule">
                        <td className="py-1 lg:py-0.5 font-semibold">{s}</td>
                        <td className="py-1 lg:py-0.5 text-right">{fmt(A!.states[s])}</td>
                        <td className="py-1 lg:py-0.5 text-right">{fmt(B!.states[s])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="mt-1 text-sm text-muted">
                  None. {nameA} and {nameB} never share a state.
                </p>
              )}
            </div>
            )}

            <footer className="text-xs leading-relaxed text-muted lg:mt-auto lg:leading-normal">
              Locations from{" "}
              <a className="underline" href="https://www.alltheplaces.xyz/">
                All the Places
              </a>{" "}
              (each chain’s store locator), updated monthly, last on {dataDate}. Well-known regional chains only: a
              Wikipedia article, 25+ locations, 30 or fewer states. Made by{" "}
              <a className="font-semibold text-ink underline" href="https://bsky.app/profile/mdevens.bsky.social">
                Marc Devens
              </a>
              .
            </footer>
        </div>
      </div>
    </div>
  );
}
