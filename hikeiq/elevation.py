"""Ground height from the Copernicus elevation model.

The model is published as one GeoTIFF per 1 x 1 degree square, about 40 MB each. The files are laid
out so that a small window can be read with HTTP range requests, so a day hike costs a few hundred
kilobytes and not the whole square.
"""

from __future__ import annotations

import os
import ssl
import urllib.error
import urllib.request
from dataclasses import dataclass
from functools import lru_cache

import certifi
import numpy as np
import rasterio
from rasterio.errors import RasterioError
from rasterio.windows import Window

BASE_30M = os.environ.get("HIKEIQ_DEM_30M", "https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com")
BASE_90M = os.environ.get("HIKEIQ_DEM_90M", "https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com")
TIMEOUT_S = 15
BLOCK = 512
MAX_SQUARES = 40

_GDAL = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_TIMEOUT": str(TIMEOUT_S),
    "GDAL_HTTP_CONNECTTIMEOUT": "8",
    "GDAL_HTTP_MAX_RETRY": "2",
    "GDAL_HTTP_RETRY_DELAY": "0.5",
    "GDAL_HTTP_MULTIRANGE": "YES",
}


# Python from python.org ships without certificates on a Mac, so certifi's are added to the system's.
_TLS = ssl.create_default_context()
_TLS.load_verify_locations(certifi.where())


class ElevationUnavailable(RuntimeError):
    """The elevation service could not be reached. Never cached, so the next request tries again."""


@dataclass(frozen=True)
class _Square:
    url: str
    width: int
    height: int
    west: float
    north: float
    step_x: float
    step_y: float


def square_url(base: str, arcsec: int, south: int, west: int) -> str:
    """Address of the square whose south-west corner is (south, west), in whole degrees."""

    ns, ew = ("N" if south >= 0 else "S"), ("E" if west >= 0 else "W")
    name = f"Copernicus_DSM_COG_{arcsec}_{ns}{abs(south):02d}_00_{ew}{abs(west):03d}_00_DEM"
    return f"{base.rstrip('/')}/{name}/{name}.tif"


def _exists(url: str) -> bool:
    try:
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=TIMEOUT_S, context=_TLS):
            return True
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return False
        raise ElevationUnavailable(f"HTTP {error.code} from the elevation service") from error
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise ElevationUnavailable(str(error)) from error


@lru_cache(maxsize=512)
def _square(south: int, west: int) -> _Square | None:
    """Open the 30 m square, else the 90 m one. None means open sea: neither model has a file there.

    The 90 m step matters: a few countries are left out of the public 30 m model, and without it
    their mountains would read as sea level.
    """

    for base, arcsec in ((BASE_30M, 10), (BASE_90M, 30)):
        url = square_url(base, arcsec, south, west)
        if not _exists(url):
            continue
        try:
            with rasterio.Env(**_GDAL), rasterio.open(f"/vsicurl/{url}") as data:
                t = data.transform
                return _Square(url, data.width, data.height, t.c, t.f, t.a, -t.e)
        except RasterioError as error:
            raise ElevationUnavailable(str(error)) from error
    return None


@lru_cache(maxsize=96)
def _block(square: _Square, row: int, col: int) -> np.ndarray:
    """One block of heights, with an extra pixel on the far sides for interpolation."""

    window = Window(
        col * BLOCK,
        row * BLOCK,
        min(BLOCK + 1, square.width - col * BLOCK),
        min(BLOCK + 1, square.height - row * BLOCK),
    )
    try:
        with rasterio.Env(**_GDAL), rasterio.open(f"/vsicurl/{square.url}") as data:
            return data.read(1, window=window).astype(np.float32)
    except RasterioError as error:
        raise ElevationUnavailable(str(error)) from error


def _sample_square(square: _Square, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    # Heights belong to pixel centres, hence the half-pixel shift. Points on the outer half pixel
    # of a square take its edge value.
    x = np.clip((lon - square.west) / square.step_x - 0.5, 0, square.width - 1)
    y = np.clip((square.north - lat) / square.step_y - 0.5, 0, square.height - 1)
    col, row = np.floor(x).astype(int), np.floor(y).astype(int)
    out = np.empty(len(lat))
    keys = np.stack([row // BLOCK, col // BLOCK], axis=1)
    for key in np.unique(keys, axis=0):
        here = np.all(keys == key, axis=1)
        block = _block(square, int(key[0]), int(key[1]))
        r, c = row[here] - key[0] * BLOCK, col[here] - key[1] * BLOCK
        r2, c2 = np.minimum(r + 1, block.shape[0] - 1), np.minimum(c + 1, block.shape[1] - 1)
        fy, fx = y[here] - row[here], x[here] - col[here]
        top = block[r, c] * (1 - fx) + block[r, c2] * fx
        bottom = block[r2, c] * (1 - fx) + block[r2, c2] * fx
        out[here] = top * (1 - fy) + bottom * fy
    return out


def sample(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Height in metres at each coordinate, interpolated between the four nearest cells."""

    lat, lon = np.asarray(lat, dtype=float), np.asarray(lon, dtype=float)
    # The floor, not int(): int(-104.99) is -104, which is the neighbouring square.
    lon = (lon + 180) % 360 - 180
    south = np.clip(np.floor(lat).astype(int), -90, 89)
    west = np.floor(lon).astype(int)
    squares = np.unique(np.stack([south, west], axis=1), axis=0)
    if len(squares) > MAX_SQUARES:
        raise ElevationUnavailable("the points are spread over too large an area")
    out = np.zeros(len(lat))
    for s, w in squares:
        square = _square(int(s), int(w))
        if square is not None:
            here = (south == s) & (west == w)
            out[here] = _sample_square(square, lat[here], lon[here])
    return out
