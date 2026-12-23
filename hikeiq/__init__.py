"""HikeIQ: reads a hiking route and works out time, climbs, steepness and effort."""

import ctypes
from pathlib import Path

__version__ = "2.0.0"

# rasterio's Linux wheels expect the system to provide libexpat, and Vercel's runtime does not. The build
# command in vercel.json puts a copy beside this file. Once it is loaded, rasterio finds it by name.
_expat = Path(__file__).with_name("libexpat.so.1")
if _expat.is_file():
    ctypes.CDLL(str(_expat))
