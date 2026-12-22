"""Offline disk-cached tile proxy for GPS-Enabled 3D Satellite Map.

Caches upstream satellite imagery, dark vector tiles, and AWS Terrarium RGB DEM
terrain tiles locally under backend/cache/tiles/{layer}/{z}/{x}/{y}.
Once viewed online, tiles serve instantaneously offline in the field.
"""

from __future__ import annotations

import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional, Tuple

TILE_SOURCES = {
    "satellite": (
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        "image/jpeg",
        "jpg",
    ),
    "street": (
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        "image/png",
        "png",
    ),
    "dark": (
        "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
        "image/png",
        "png",
    ),
    "terrain": (
        "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        "image/png",
        "png",
    ),
}

CACHE_ROOT = Path(__file__).resolve().parents[2] / "cache" / "tiles"


def fetch_cached_tile(layer: str, z: int, x: int, y: int) -> Tuple[Optional[bytes], str, bool]:
    """Return (tile_bytes, media_type, from_cache). Returns (None, '', False) on failure."""
    spec = TILE_SOURCES.get(layer)
    if spec is None:
        return None, "", False
    if z < 0 or z > 20 or x < 0 or y < 0:
        return None, "", False

    url_tpl, media_type, ext = spec
    cache_path = CACHE_ROOT / layer / str(z) / str(x) / f"{y}.{ext}"

    if cache_path.is_file():
        try:
            return cache_path.read_bytes(), media_type, True
        except OSError:
            pass

    url = url_tpl.format(z=z, x=x, y=y)
    req = urllib.request.Request(url, headers={"User-Agent": "OffGridGCS/1.1"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = resp.read()
    except (urllib.error.URLError, TimeoutError, OSError):
        return None, media_type, False

    if not data:
        return None, media_type, False

    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_bytes(data)
    except OSError:
        pass

    return data, media_type, False


def tile_cache_stats() -> dict:
    total_files = 0
    total_bytes = 0
    by_layer: dict[str, int] = {}
    if CACHE_ROOT.is_dir():
        for layer_dir in CACHE_ROOT.iterdir():
            if not layer_dir.is_dir():
                continue
            count = 0
            for root, _dirs, files in os.walk(layer_dir):
                for f in files:
                    count += 1
                    try:
                        total_bytes += os.path.getsize(os.path.join(root, f))
                    except OSError:
                        pass
            by_layer[layer_dir.name] = count
            total_files += count
    return {
        "cache_dir": str(CACHE_ROOT),
        "total_tiles": total_files,
        "size_mb": round(total_bytes / (1024 * 1024), 2),
        "by_layer": by_layer,
    }
