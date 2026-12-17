#!/usr/bin/env python3
"""Build ChainVenn's static data from the latest All the Places run.

Reads only the needed spider files out of the remote output.zip using HTTP
range requests, keeps US locations, groups them by brand, dedupes, and writes:

  public/data/brands.json          list of regional brands with counts/states
  public/data/brands/<slug>.json   [[lon, lat, "City, ST"], ...] per brand
  public/data/meta.json            run id + build time

Standard library only, so it runs anywhere Python 3.10+ does.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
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

MAX_STATES = 15          # "regional" = present in at most this many states
MIN_STORES = 10          # ignore tiny brands
MAX_SPIDER_BYTES = 40_000_000  # skip huge national/global spiders
DEDUPE_DEG = 0.001       # ~100 m grid for collapsing duplicate points

# Categories that aren't "places you'd visit" and only add noise.
SKIP_TAGS = {
    ("amenity", "atm"), ("amenity", "charging_station"), ("amenity", "post_box"),
    ("amenity", "vending_machine"), ("amenity", "parcel_locker"),
    ("amenity", "bicycle_rental"), ("amenity", "car_sharing"),
    ("amenity", "parking"), ("amenity", "drinking_water"),
    ("amenity", "recycling"), ("amenity", "bureau_de_change"),
    ("amenity", "money_transfer"), ("office", "estate_agent"),
    ("vending", None),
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
    total = int(urllib.request.urlopen(
        urllib.request.Request(url, headers={**UA, "Range": "bytes=0-0"})).headers["Content-Range"].split("/")[1])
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


def skip_feature(p: dict) -> bool:
    for k, v in SKIP_TAGS:
        if k in p and (v is None or p[k] == v):
            return True
    return False


def titlecase(s: str) -> str:
    return s.title() if s and (s.islower() or s.isupper()) else s


def main():
    runs = json.loads(get(HISTORY_URL))
    run = runs[-1]
    url = run["output_url"]
    print(f"run {run['run_id']} ({run['spiders']} spiders)", flush=True)

    listing = zip_listing(url)
    cands = [e for e in listing if candidate(e[0], e[3])]
    print(f"{len(cands)} candidate spiders, {sum(e[2] for e in cands) / 1e6:.0f} MB compressed", flush=True)

    polys = load_states()
    brands: dict[str, dict] = {}
    points: dict[str, dict] = defaultdict(dict)

    def fetch(e):
        try:
            return e[0], json.loads(zip_read(url, e[1], e[2], e[4]))
        except Exception as ex:  # noqa: BLE001
            print(f"  ! {e[0]}: {ex}", file=sys.stderr)
            return e[0], None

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
                if not brand or skip_feature(p):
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
                key = p.get("brand:wikidata") or f"name:{brand.lower()}"
                b = brands.setdefault(key, {"names": defaultdict(int), "wikidata": p.get("brand:wikidata"),
                                            "spiders": set()})
                b["names"][brand] += 1
                b["spiders"].add(name.rsplit("/", 1)[-1][:-8])
                cell = (round(x / DEDUPE_DEG), round(y / DEDUPE_DEG))
                if cell not in points[key]:
                    city = titlecase((p.get("addr:city") or "").strip())
                    points[key][cell] = [round(x, 5), round(y, 5), f"{city}, {st}" if city else st, st]

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "brands").mkdir(exist_ok=True)
    for old in (OUT / "brands").glob("*.json"):
        old.unlink()

    index, used = [], set()
    for key, b in brands.items():
        pts = list(points[key].values())
        states = defaultdict(int)
        for pt in pts:
            states[pt[3]] += 1
        if len(pts) < MIN_STORES or len(states) > MAX_STATES:
            continue
        name = max(b["names"].items(), key=lambda kv: kv[1])[0]
        slug = slugify(name) or slugify(key)
        if slug in used:
            slug = f"{slug}-{slugify(b['wikidata'] or key)}"
        used.add(slug)
        (OUT / "brands" / f"{slug}.json").write_text(
            json.dumps([pt[:3] for pt in pts], separators=(",", ":")))
        index.append({
            "slug": slug, "name": name, "count": len(pts),
            "states": dict(sorted(states.items(), key=lambda kv: -kv[1])),
            "wikidata": b["wikidata"],
        })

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
