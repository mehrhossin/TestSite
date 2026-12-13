#!/usr/bin/env python3
"""
Download offline Esri World Imagery satellite tiles covering the exact 4-corner
bounding box around the cafe, so the map works 100% locally/offline as well as online.
"""
import math
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

CORNERS = [
    (36.276690, 52.748590),
    (36.276759, 52.716661),
    (36.261674, 52.717005),
    (36.263507, 52.750564),
]

NORTH = max(c[0] for c in CORNERS)
SOUTH = min(c[0] for c in CORNERS)
WEST = min(c[1] for c in CORNERS)
EAST = max(c[1] for c in CORNERS)

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "tiles")
ZOOMS = [14, 15, 16, 17]
MARGIN = 1


def deg2num(lat_deg: float, lon_deg: float, zoom: int):
    lat_rad = math.radians(lat_deg)
    n = 2.0 ** zoom
    xtile = int((lon_deg + 180.0) / 360.0 * n)
    ytile = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return xtile, ytile


def download_tile(z: int, x: int, y: int):
    # Leaflet uses /tiles/{z}/{x}/{y}.jpg by default
    dest_dir = os.path.join(OUT_DIR, str(z), str(x))
    os.makedirs(dest_dir, exist_ok=True)
    dest_path = os.path.join(dest_dir, f"{y}.jpg")
    if os.path.exists(dest_path) and os.path.getsize(dest_path) > 500:
        return "cached"
    # Esri World Imagery uses /tile/{z}/{y}/{x}
    url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
    req = urllib.request.Request(url, headers={"User-Agent": "CafeScenicMapOfflineBuilder/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                if len(data) > 200:
                    with open(dest_path, "wb") as f:
                        f.write(data)
                    return "ok"
        except Exception:
            pass
    return f"fail:{z}/{x}/{y}"


def main():
    tasks = []
    for z in ZOOMS:
        x1, y1 = deg2num(NORTH, WEST, z)
        x2, y2 = deg2num(SOUTH, EAST, z)
        for x in range(x1 - MARGIN, x2 + MARGIN + 1):
            for y in range(y1 - MARGIN, y2 + MARGIN + 1):
                tasks.append((z, x, y))

    print(f"Downloading {len(tasks)} satellite tiles for zoom levels {ZOOMS}...")
    ok = cached = fail = 0
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = [pool.submit(download_tile, z, x, y) for z, x, y in tasks]
        for fut in as_completed(futures):
            res = fut.result()
            if res == "ok":
                ok += 1
            elif res == "cached":
                cached += 1
            else:
                fail += 1
                print("  ", res)

    print(f"Done! Downloaded: {ok}, Cached: {cached}, Failed: {fail}")


if __name__ == "__main__":
    main()
