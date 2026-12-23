#!/usr/bin/env python3
"""Build ChainVenn's static data from the latest All the Places run.

Reads only the needed spider files out of the remote output.zip using HTTP
range requests, keeps US locations, groups them by brand, dedupes, and writes:

  public/data/brands.json          list of regional brands with counts/states
  public/data/brands/<slug>.json   [[lon, lat, "City, ST"], ...] per brand
  public/data/addresses/<slug>.json  [["123 Main St", "08540"], ...] in the same
                                     order, or 0 where the address is unknown
  public/data/meta.json            run id + build time

Standard library only, so it runs anywhere Python 3.10+ does.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import math
import re
import struct
import sys
import time
import unicodedata
import urllib.request
import zlib
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data"
STATES_FILE = Path(__file__).resolve().parent / "us-states.json"

HISTORY_URL = "https://data.alltheplaces.xyz/runs/history.json"
UA = {"User-Agent": "ChainVenn data builder"}

MAX_STATES = 30          # "regional" = present in at most this many states
MIN_STORES = 25          # ignore tiny brands
MAX_DAMAGED = 0.05       # reject a run if more than this share of known chains shrank badly

# Chains people would recognize: those with an English Wikipedia article
# (checked through each brand's Wikidata ID), plus a few known misses where
# the store data links to a different Wikidata item than the article does.
ALWAYS_INCLUDE = {"checkers", "rallys", "mapco", "eggs-up-grill", "nekter-juice-bar"}
MAX_SPIDER_BYTES = 40_000_000  # skip huge national/global spiders
MAX_OUTSIDE_MI = 10      # drop a location plotted farther than this outside its own state
DEDUPE_DEG = 0.001       # ~100 m grid for collapsing duplicate points

# Only "fun" places: food, drink, convenience/gas and groceries. Each store is
# matched to the first category whose tag it carries; brands are labeled by
# their most common category.
CATEGORIES = [
    ("Ice cream", [("amenity", "ice_cream")]),
    ("Coffee", [("amenity", "cafe"), ("shop", "coffee")]),
    ("Bakery and donuts", [("shop", "bakery"), ("shop", "pastry"), ("shop", "confectionery")]),
    ("Fast food", [("amenity", "fast_food")]),
    ("Restaurant", [("amenity", "restaurant"), ("amenity", "food_court")]),
    ("Bar", [("amenity", "bar"), ("amenity", "pub"), ("amenity", "biergarten"), ("craft", "brewery")]),
    ("Gas and convenience", [("shop", "convenience"), ("amenity", "fuel")]),
    ("Grocery", [("shop", "supermarket"), ("shop", "grocery"), ("shop", "deli"), ("shop", "butcher"),
                 ("shop", "greengrocer"), ("shop", "wholesale")]),
]

# Outdated or oddly punctuated names in the source data, by slug.
NAMES = {"bojangles": "Bojangles", "zaxbys": "Zaxbys", "which-wich": "Which Wich"}

# Brands that match a fun category but aren't the kind of chain people mean:
# banks with cafes, big-box stores, and gas-pump brands with no store identity.
EXCLUDE = {
    "capital-one", "target", "walmart-neighborhood-market", "loves-alternative-energy",
    "texaco", "shell", "amoco", "arco", "lukoil", "cenex", "sunoco", "sprint", "minnoco",
    "certified", "valero", "marathon", "phillips-66", "conoco", "chevron", "exxon", "mobil",
    "bp", "citgo", "gulf", "sinclair", "76", "speedway", "one9",
}

STATE_NAMES = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
    "colorado": "CO", "connecticut": "CT", "delaware": "DE", "district of columbia": "DC",
    "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID", "illinois": "IL",
    "indiana": "IN", "iowa": "IA", "kansas": "KS", "kentucky": "KY", "louisiana": "LA",
    "maine": "ME", "maryland": "MD", "massachusetts": "MA", "michigan": "MI",
    "minnesota": "MN", "mississippi": "MS", "missouri": "MO", "montana": "MT",
    "nebraska": "NE", "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
    "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND",
    "ohio": "OH", "oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA",
    "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", "tennessee": "TN",
    "texas": "TX", "utah": "UT", "vermont": "VT", "virginia": "VA", "washington": "WA",
    "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
}
STATE_CODES = set(STATE_NAMES.values())
FIPS = {
    "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT",
    "10": "DE", "11": "DC", "12": "FL", "13": "GA", "15": "HI", "16": "ID", "17": "IL",
    "18": "IN", "19": "IA", "20": "KS", "21": "KY", "22": "LA", "23": "ME", "24": "MD",
    "25": "MA", "26": "MI", "27": "MN", "28": "MS", "29": "MO", "30": "MT", "31": "NE",
    "32": "NV", "33": "NH", "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND",
    "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI", "45": "SC", "46": "SD",
    "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA", "54": "WV",
    "55": "WI", "56": "WY",
}


def get(url: str, rng: tuple[int, int] | None = None, tries: int = 4) -> bytes:
    headers = dict(UA)
    if rng:
        headers["Range"] = f"bytes={rng[0]}-{rng[1]}"
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                return r.read()
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 ** i)
    raise RuntimeError("unreachable")


# ---------------------------------------------------------------- remote zip
def zip_listing(url: str):
    """Return [(name, header_offset, compressed_size, method)] from the central directory."""
    for i in range(5):
        req = urllib.request.Request(url, headers={**UA, "Range": "bytes=0-0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            size = resp.headers["Content-Range"]
        if size:
            break
        time.sleep(2 ** i)  # the server now and then ignores the range
    else:
        raise RuntimeError(f"no partial downloads from {url}")
    total = int(size.split("/")[1])
    tail = get(url, (total - 65_536 - 22, total - 1))
    eocd = tail.rfind(b"PK\x05\x06")
    cd_size, cd_off = struct.unpack("<II", tail[eocd + 12:eocd + 20])
    entries_total = struct.unpack("<H", tail[eocd + 10:eocd + 12])[0]
    # ZIP64 (file is > 4 GB or many entries)
    if cd_off == 0xFFFFFFFF or cd_size == 0xFFFFFFFF or entries_total == 0xFFFF:
        loc = tail.rfind(b"PK\x06\x07")
        z64_off = struct.unpack("<Q", tail[loc + 8:loc + 16])[0]
        z64 = get(url, (z64_off, z64_off + 55))
        cd_size, cd_off = struct.unpack("<QQ", z64[40:56])
    cd = get(url, (cd_off, cd_off + cd_size - 1))
    out, p = [], 0
    while p < len(cd) and cd[p:p + 4] == b"PK\x01\x02":
        method = struct.unpack("<H", cd[p + 10:p + 12])[0]
        csize, usize = struct.unpack("<II", cd[p + 20:p + 28])
        nlen, xlen, clen = struct.unpack("<HHH", cd[p + 28:p + 34])
        hoff = struct.unpack("<I", cd[p + 42:p + 46])[0]
        name = cd[p + 46:p + 46 + nlen].decode()
        extra = cd[p + 46 + nlen:p + 46 + nlen + xlen]
        if 0xFFFFFFFF in (csize, usize, hoff):
            q = 0
            while q < len(extra):
                hid, hlen = struct.unpack("<HH", extra[q:q + 4])
                if hid == 1:
                    vals = list(struct.unpack(f"<{hlen // 8}Q", extra[q + 4:q + 4 + hlen]))
                    if usize == 0xFFFFFFFF: usize = vals.pop(0)
                    if csize == 0xFFFFFFFF: csize = vals.pop(0)
                    if hoff == 0xFFFFFFFF: hoff = vals.pop(0)
                q += 4 + hlen
        out.append((name, hoff, csize, usize, method))
        p += 46 + nlen + xlen + clen
    return out


def zip_read(url: str, hoff: int, csize: int, method: int) -> bytes:
    end = hoff + 30 + 1024 + csize
    blob = get(url, (hoff, end))
    # Large ranges sometimes come back short; keep fetching the remainder.
    for _ in range(20):
        if len(blob) >= end - hoff + 1:
            break
        more = get(url, (hoff + len(blob), end))
        if not more:
            break
        blob += more
    nlen, xlen = struct.unpack("<HH", blob[26:30])
    start = 30 + nlen + xlen
    data = blob[start:start + csize]
    if len(data) != csize:
        raise IOError(f"short read {len(data)}/{csize}")
    if method == 0:
        return data
    d = zlib.decompressobj(-15)
    return d.decompress(data) + d.flush()


# ---------------------------------------------------------------- geography
def load_states():
    gj = json.loads(STATES_FILE.read_text())
    polys = []
    for f in gj["features"]:
        code = FIPS.get(str(f["id"]).zfill(2))
        if not code:
            continue
        g = f["geometry"]
        rings_sets = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        for rings in rings_sets:
            xs = [c[0] for c in rings[0]]; ys = [c[1] for c in rings[0]]
            polys.append((code, (min(xs), min(ys), max(xs), max(ys)), rings))
    return polys


def in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]; xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-15) + xi:
            inside = not inside
        j = i
    return inside


def state_at(x, y, polys):
    for code, (a, b, c, d), rings in polys:
        if a <= x <= c and b <= y <= d and in_ring(x, y, rings[0]) and not any(in_ring(x, y, h) for h in rings[1:]):
            return code
    return None


def miles_outside(x, y, state, polys) -> float:
    """How far a point is from the state it claims to be in; 0 if inside."""
    kx, ky = 69.17 * math.cos(math.radians(y)), 69.0
    best = math.inf
    for code, _, rings in polys:
        if code != state:
            continue
        ring = rings[0]
        if in_ring(x, y, ring):
            return 0.0
        for (ax, ay), (bx, by) in zip(ring, ring[1:]):
            ax, ay, bx, by = (ax - x) * kx, (ay - y) * ky, (bx - x) * kx, (by - y) * ky
            dx, dy = bx - ax, by - ay
            length = dx * dx + dy * dy
            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / length)) if length else 0.0
            best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best


def norm_state(v):
    if not v:
        return None
    v = str(v).strip()
    if v.upper() in STATE_CODES:
        return v.upper()
    return STATE_NAMES.get(v.lower())


# ---------------------------------------------------------------- helpers
def slugify(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = s.replace("&", " and ").replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def candidate(name: str, usize: int) -> bool:
    if not name.endswith(".geojson") or usize == 0 or usize > MAX_SPIDER_BYTES:
        return False
    stem = name.rsplit("/", 1)[-1][:-8]
    parts = stem.split("_")
    if "us" in parts:
        return True
    # trailing 2-letter country codes (e.g. _gb, _au_nz) mean non-US
    tail = [p for p in parts[1:] if len(p) == 2]
    return not (tail and parts[-1] == tail[-1])


def category(p: dict) -> str | None:
    for label, tags in CATEGORIES:
        for k, v in tags:
            if p.get(k) == v:
                return label
    return None


def titlecase(s: str) -> str:
    return s.title() if s and (s.islower() or s.isupper()) else s


def street_address(p: dict) -> str:
    """The street line of a location's address, or "" if the source has none."""
    s = p.get("addr:street_address") or ""
    if not s and p.get("addr:street"):
        s = f"{p.get('addr:housenumber') or ''} {p['addr:street']}"
    if not s:
        # Some only publish one long line: keep its first part if it starts with a house number.
        first = str(p.get("addr:full") or "").split(",")[0]
        s = first if re.match(r"\d", first.strip()) else ""
    s = re.sub(r"\s+", " ", str(s)).strip(" ,")
    s = re.sub(r"^(\d+), ", r"\1 ", s)  # "2515, White Bear Avenue"
    if s.isupper() or s.islower():
        s = re.sub(r"[A-Za-z0-9']+", lambda m: m[0].capitalize(), s.lower())
        s = re.sub(r"\b(Nw|Ne|Sw|Se|Us|Fm|Sr|Cr)\b", lambda m: m[0].upper(), s)
    s = re.sub(r"(\d)(St|Nd|Rd|Th)\b", lambda m: m[1] + m[2].lower(), s)  # "4Th St"
    return re.sub(r"\b[A-Z][a-z]-\d+[a-z]?\b", lambda m: m[0].upper(), s)  # "Ny-17m"


def zip_code(p: dict) -> str:
    m = re.match(r"\s*(\d{5})(?!\d)", str(p.get("addr:postcode") or ""))
    # A few sources repeat the house number as the ZIP.
    return m[1] if m and not street_address(p).startswith(m[1]) else ""


def is_test(p: dict) -> bool:
    """Placeholder entries some chains leave in their store locator."""
    return (p.get("addr:city") or "").strip().lower() == "test" or "test location" in street_address(p).lower()


def with_enwiki(qids: list[str]) -> set[str] | None:
    """Wikidata IDs that have an English Wikipedia article, or None if Wikidata can't be reached."""
    import urllib.parse
    found: set[str] = set()
    try:
        for i in range(0, len(qids), 50):
            q = urllib.parse.urlencode({
                "action": "wbgetentities", "ids": "|".join(qids[i:i + 50]),
                "props": "sitelinks", "sitefilter": "enwiki", "format": "json",
            })
            d = json.loads(get(f"https://www.wikidata.org/w/api.php?{q}"))
            for k, v in d.get("entities", {}).items():
                if (v.get("sitelinks") or {}).get("enwiki"):
                    found.add(k)
    except Exception as ex:  # noqa: BLE001
        print(f"  ! Wikidata check failed, keeping all brands: {ex}", file=sys.stderr)
        return None
    return found


def damaged(old: list[dict], new: list[dict]) -> list[str]:
    """Chains from the last build that vanished or lost over a fifth of their locations."""
    count = {r["slug"]: r["count"] for r in new}
    return [r["slug"] for r in old if count.get(r["slug"], 0) < 0.8 * r["count"]]


def main():
    global OUT
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", help="All the Places run id to use instead of the newest")
    ap.add_argument("--out", type=Path, default=OUT, help="where to write the data")
    ap.add_argument("--force", action="store_true", help="accept the run even if many chains shrank")
    args = ap.parse_args()
    OUT = args.out
    published = ROOT / "public" / "data" / "brands.json"
    previous = json.loads(published.read_text()) if published.exists() else []

    runs = json.loads(get(HISTORY_URL))
    if args.run:
        runs = runs[: next(i for i, x in enumerate(runs) if x["run_id"] == args.run) + 1]
    run = runs[-1]
    url = run["output_url"]
    print(f"run {run['run_id']} ({run['spiders']} spiders)", flush=True)

    listing = [(url, *e) for e in zip_listing(url)]
    # Spiders sometimes come back empty for a week; fall back to the most
    # recent earlier run (up to 4 back) that has data for them.
    empty = {e[1] for e in listing if e[4] == 0}
    for prev in reversed(runs[-5:-1]):
        if not empty:
            break
        try:
            older = {e[0]: e for e in zip_listing(prev["output_url"])}
        except Exception as ex:  # noqa: BLE001
            print(f"  ! listing {prev['run_id']}: {ex}", file=sys.stderr)
            continue
        for i, e in enumerate(listing):
            o = older.get(e[1])
            if e[1] in empty and o and o[3] > 0:
                listing[i] = (prev["output_url"], *o)
                empty.discard(e[1])
    cands = [e for e in listing if candidate(e[1], e[4])]
    print(f"{len(cands)} candidate spiders, {sum(e[3] for e in cands) / 1e6:.0f} MB compressed", flush=True)

    polys = load_states()
    brands: dict[str, dict] = {}
    points: dict[str, dict] = defaultdict(dict)

    def parse(raw: bytes) -> dict:
        try:
            return json.loads(raw)
        except ValueError:
            # Tolerate a damaged file: ATP writes one feature per line.
            feats = []
            for line in raw.decode("utf-8", "replace").splitlines():
                line = line.strip().rstrip(",")
                if line.startswith('{"type": "Feature"') or line.startswith('{"type":"Feature"'):
                    try:
                        feats.append(json.loads(line))
                    except ValueError:
                        pass
            return {"features": feats}

    def fetch(e):
        src, name, hoff, csize, _usize, method = e
        try:
            return name, parse(zip_read(src, hoff, csize, method))
        except Exception as ex:  # noqa: BLE001
            print(f"  ! {name}: {ex}", file=sys.stderr)
            return name, None

    done = 0
    with cf.ThreadPoolExecutor(16) as pool:
        for name, gj in pool.map(fetch, cands):
            done += 1
            if done % 250 == 0:
                print(f"  {done}/{len(cands)}", flush=True)
            if not gj:
                continue
            for f in gj.get("features", []):
                g = f.get("geometry") or {}
                if g.get("type") != "Point":
                    continue
                p = f.get("properties") or {}
                brand = (p.get("brand") or "").strip()
                cat = category(p)
                if not brand or not cat:
                    continue
                country = (p.get("addr:country") or "").upper()
                if country and country not in ("US", "USA"):
                    continue
                try:
                    x, y = float(g["coordinates"][0]), float(g["coordinates"][1])
                except (TypeError, ValueError, IndexError, KeyError):
                    continue
                if not (-180 <= x <= -60 and 17 <= y <= 72):
                    continue
                st = norm_state(p.get("addr:state")) if country else None
                if not st:
                    st = state_at(x, y, polys)
                    if not st:
                        continue
                if is_test(p):
                    continue
                key = p.get("brand:wikidata") or f"name:{brand.lower()}"
                b = brands.setdefault(key, {"names": defaultdict(int), "cats": defaultdict(int), "foods": defaultdict(int), "wikidata": p.get("brand:wikidata"),
                                            "spiders": set()})
                b["names"][brand] += 1
                b["cats"][cat] += 1
                for food in str(p.get("cuisine") or "").lower().split(";"):
                    if food.strip():
                        b["foods"][food.strip()] += 1
                b["spiders"].add(name.rsplit("/", 1)[-1][:-8])
                cell = (round(x / DEDUPE_DEG), round(y / DEDUPE_DEG))
                if cell not in points[key]:
                    city = titlecase((p.get("addr:city") or "").strip())
                    points[key][cell] = [round(x, 5), round(y, 5), f"{city}, {st}" if city else st, st,
                                         street_address(p), zip_code(p)]

    OUT.mkdir(parents=True, exist_ok=True)
    for folder in ("brands", "addresses"):
        (OUT / folder).mkdir(exist_ok=True)
        for old in (OUT / folder).glob("*.json"):
            old.unlink()

    index, used, misplaced = [], set(), 0
    for key, b in brands.items():
        pts = list(points[key].values())
        if len(pts) < MIN_STORES:
            continue
        # Typos in a store locator put some locations in the sea or across the country.
        placed = [pt for pt in pts if miles_outside(pt[0], pt[1], pt[3], polys) <= MAX_OUTSIDE_MI]
        misplaced += len(pts) - len(placed)
        pts = placed
        states = defaultdict(int)
        for pt in pts:
            states[pt[3]] += 1
        if len(pts) < MIN_STORES or len(states) > MAX_STATES:
            continue
        name = max(b["names"].items(), key=lambda kv: kv[1])[0]
        slug = slugify(name) or slugify(key)
        if slug in EXCLUDE:
            continue
        name = NAMES.get(slug, name)
        if slug in used:
            slug = f"{slug}-{slugify(b['wikidata'] or key)}"
        used.add(slug)
        (OUT / "brands" / f"{slug}.json").write_text(
            json.dumps([pt[:3] for pt in pts], separators=(",", ":")))
        (OUT / "addresses" / f"{slug}.json").write_text(
            json.dumps([pt[4:6] if pt[4] else 0 for pt in pts], separators=(",", ":"), ensure_ascii=False))
        index.append({
            "slug": slug, "name": name, "count": len(pts),
            "states": dict(sorted(states.items(), key=lambda kv: -kv[1])),
            "category": max(b["cats"].items(), key=lambda kv: kv[1])[0],
            "cuisine": sorted(f for f, n in b["foods"].items() if n >= sum(b["cats"].values()) / 2),
            "wikidata": b["wikidata"],
        })

    print(f"  dropped {misplaced} locations plotted outside their own state", flush=True)
    known = with_enwiki(sorted({r["wikidata"] for r in index if r["wikidata"]}))
    if known is not None:
        drop = [r for r in index if r["wikidata"] not in known and r["slug"] not in ALWAYS_INCLUDE]
        for r in drop:
            for folder in ("brands", "addresses"):
                (OUT / folder / f"{r['slug']}.json").unlink(missing_ok=True)
        index = [r for r in index if r not in drop]
        print(f"  dropped {len(drop)} brands without a Wikipedia article", flush=True)

    # Some upstream runs come out half-finished. Fail rather than publish one:
    # the refresh workflow then commits nothing and the site keeps its data.
    bad = damaged(previous, index)
    print(f"  {len(bad)} of {len(previous)} known chains vanished or shrank by over 20%: {', '.join(bad[:30])}", flush=True)
    if previous and len(bad) > MAX_DAMAGED * len(previous) and not args.force:
        sys.exit("This run looks incomplete; not using it. Try an earlier one with --run, or --force to accept it.")

    index.sort(key=lambda r: (-r["count"], r["name"]))
    (OUT / "brands.json").write_text(json.dumps(index, separators=(",", ":")))
    (OUT / "meta.json").write_text(json.dumps({
        "run_id": run["run_id"], "run_end": run.get("end_time"),
        "built": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "brands": len(index),
    }))
    print(f"wrote {len(index)} regional brands", flush=True)


if __name__ == "__main__":
    main()
