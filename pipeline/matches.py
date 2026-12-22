"""Check the hand-picked matchups in lib/matches.json against the current data.

    python3 pipeline/matches.py            print what needs a person to look at
    python3 pipeline/matches.py --all      also show how near every match is

lib/matches.json lists, for each chain, up to three chains to compare it with,
closest first. An empty list means someone looked and nothing fits. Matches are
chosen by hand: same kind of chain first, then same part of the country. This
script never edits the file. It reports:

  * new chains with no entry yet, with nearby chains of the same kind as ideas
  * matches that point at a chain no longer in the data
  * matches whose locations are never near each other
"""
from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
NEAR_MI = 50
MEALS = {"Fast food", "Restaurant"}


def nearby(index: list[dict]) -> dict[str, dict[str, float]]:
    """near[a][b] = share of a's locations with a b within NEAR_MI."""
    pts = {b["slug"]: json.loads((DATA / "brands" / f"{b['slug']}.json").read_text()) for b in index}
    grid: dict[tuple[int, int], list[tuple[str, float, float]]] = defaultdict(list)
    for slug, stores in pts.items():
        for lon, lat, *_ in stores:
            grid[(math.floor(lon), math.floor(lat))].append((slug, lon, lat))
    near: dict[str, dict[str, float]] = {}
    for slug, stores in pts.items():
        hits: dict[str, int] = defaultdict(int)
        for lon, lat, *_ in stores:
            kx = 69.17 * math.cos(math.radians(lat))
            dx, dy = NEAR_MI / kx, NEAR_MI / 69
            seen = {slug}
            for gx in range(math.floor(lon - dx), math.floor(lon + dx) + 1):
                for gy in range(math.floor(lat - dy), math.floor(lat + dy) + 1):
                    for other, x, y in grid.get((gx, gy), ()):
                        if other not in seen and ((x - lon) * kx) ** 2 + ((y - lat) * 69) ** 2 <= NEAR_MI**2:
                            seen.add(other)
            for other in seen - {slug}:
                hits[other] += 1
        near[slug] = {o: n / len(stores) for o, n in hits.items()}
    return near


def alike(a: dict, b: dict) -> bool:
    if a["category"] in MEALS and b["category"] in MEALS:
        return bool(set(a["cuisine"]) & set(b["cuisine"]))
    return a["category"] == b["category"]


def main() -> None:
    index = json.loads((DATA / "brands.json").read_text())
    matches: dict[str, list[str]] = json.loads((ROOT / "lib" / "matches.json").read_text())
    by = {b["slug"]: b for b in index}
    near = nearby(index)

    new = [b for b in index if b["slug"] not in matches]
    if new:
        print(f"### New chains to match ({len(new)})\n")
        print("Add each one to `lib/matches.json`, closest match first, or `[]` if nothing fits. "
              "The ideas are only nearby chains of the same kind.\n")
        for b in new:
            a = b["slug"]
            score = {o: math.sqrt(s * near[o].get(a, 0)) for o, s in near[a].items() if alike(b, by[o])}
            ideas = sorted(score, key=lambda o: -score[o])[:4]
            print(f"- `{a}`: {b['name']}, {b['category'].lower()}, {b['count']} locations in "
                  f"{'/'.join(list(b['states'])[:4])}. Ideas: {', '.join(ideas) or 'none'}")
        print()

    gone = [(a, m) for a, ms in matches.items() if a in by for m in ms if m not in by]
    if gone:
        print("### Matches no longer in the data\n")
        for a, m in gone:
            print(f"- `{a}` points to `{m}`")
        print()

    far = [(a, m) for a, ms in matches.items() if a in by for m in ms if m in by and m not in near[a]]
    if far:
        print(f"### Matches never within {NEAR_MI} miles of each other\n")
        for a, m in far:
            print(f"- `{a}` and `{m}`")
        print()

    if "--all" in sys.argv:
        for a, ms in matches.items():
            if a in by:
                print(a, "->", ", ".join(f"{m} {near[a].get(m, 0):.0%}/{near.get(m, {}).get(a, 0):.0%}" for m in ms))


if __name__ == "__main__":
    main()
