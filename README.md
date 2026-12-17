# ChainVenn

See where two regional chains overlap. Pick any two (Wawa and Sheetz, Whataburger and In-N-Out) and the map shades each chain's territory, with the shared ground in purple.

Live at [chainvenn.marcdevens.com](https://chainvenn.marcdevens.com).

## How it works

- **Data:** [All the Places](https://www.alltheplaces.xyz/) (CC0), which collects locations from each chain's own store locator. `pipeline/build_data.py` reads the latest weekly run, keeps well-known regional chains (an English Wikipedia article, at least 25 US locations, 30 or fewer states, food/coffee/gas/grocery-type categories), dedupes locations within about 100 m, and writes one small JSON file per chain to `public/data/`.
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

A GitHub Action (`.github/workflows/refresh-data.yml`) does this on the 1st of each month and commits the result, which redeploys the site.
