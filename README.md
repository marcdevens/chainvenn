# ChainVenn

See where two regional chains overlap. Pick any two (Wawa and Sheetz, Whataburger and In-N-Out) and the map shades each chain's territory, with the shared ground in purple.

Live at [chainvenn.marcdevens.com](https://chainvenn.marcdevens.com).

## How it works

- **Data:** [All the Places](https://www.alltheplaces.xyz/) (CC0), which collects locations from each chain's own store locator. `pipeline/build_data.py` reads the latest weekly run, keeps well-known regional chains (an English Wikipedia article, at least 25 US locations, 30 or fewer states, food/coffee/gas/grocery-type categories), dedupes locations within about 100 m, and writes one small JSON file per chain to `public/data/`. Street addresses go in separate files (`public/data/addresses/`) that load only when someone taps a location. Locations plotted more than 10 miles outside the state in their address are dropped as typos.
- **Suggested matchups:** `lib/matches.json`, picked by hand: up to three chains for each one, closest first, by kind of chain and then region. `[]` means nothing fits. After each refresh, `pipeline/matches.py` lists new chains that need a match (and matches that stopped making sense) in a GitHub issue; until someone adds an entry, the site just shows no suggestion.
- **Territory:** each location is buffered by the chosen radius using H3 hexagons (`lib/overlap.ts`); overlap is where both chains' hexes meet.
- **Map:** MapLibre GL with OpenFreeMap tiles, restyled in `lib/mapLayers.ts`.
- **Link previews:** `app/[pair]/opengraph-image.tsx` draws each matchup on a US map.

## Running it

```bash
npm install
npm run dev
```

Refresh the data by hand (stdlib Python, about a minute):

```bash
npm run data
```

A GitHub Action (`.github/workflows/refresh-data.yml`) does this on the 1st of each month and commits the result, which redeploys the site. If more than 5% of known chains vanish or lose over a fifth of their locations, the build rejects that run as incomplete and the site keeps its current data.
