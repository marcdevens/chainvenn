"""Work out which chains are the best comparison for each chain.

Adds a "near" list (slugs, best match first) to every entry in brands.json.
build_data.py calls this; it can also be run alone on the existing data:

    python3 pipeline/neighbors.py

Two chains score well when many of A's locations have a B nearby AND many of
B's have an A nearby. Needing both keeps giants from topping every list.
Similar kinds of chains (same category, same food) count for more.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "public" / "data"
NEAR_MI = 25
TOP = 6
MEALS = {"Fast food", "Restaurant"}


def kinship(a: dict, b: dict) -> float:
    ca, cb = a["category"], b["category"]
    if ca != cb and not {ca, cb} <= MEALS:
        return 0.2
    fa, fb = set(a.get("cuisine", [])), set(b.get("cuisine", []))
    if ca in MEALS:
        if fa & fb:
            return 1.0
        return 0.4 if fa and fb else 0.5
    return 1.0


def add_neighbors(index: list[dict], data: Path = DATA) -> None:
    pts = {b["slug"]: json.loads((data / "brands" / f"{b['slug']}.json").read_text()) for b in index}
    grid: dict[tuple[int, int], list[tuple[str, float, float]]] = defaultdict(list)
    for slug, stores in pts.items():
        for lon, lat, *_ in stores:
            grid[(math.floor(lon), math.floor(lat))].append((slug, lon, lat))

    # near[a][b] = how many of a's locations have a b within NEAR_MI
    near: dict[str, dict[str, int]] = {s: defaultdict(int) for s in pts}
    for slug, stores in pts.items():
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
                near[slug][other] += 1

    by = {b["slug"]: b for b in index}
    for b in index:
        a = b["slug"]
        score = {
            o: math.sqrt(n / len(pts[a]) * near[o][a] / len(pts[o])) * kinship(b, by[o]) for o, n in near[a].items()
        }
        b["near"] = sorted(score, key=lambda o: (-score[o], o))[:TOP]


if __name__ == "__main__":
    f = DATA / "brands.json"
    index = json.loads(f.read_text())
    add_neighbors(index)
    f.write_text(json.dumps(index, separators=(",", ":")))
    print(f"added neighbors to {len(index)} brands")
