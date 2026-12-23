"""The example routes that ship with the app, analysed ahead of time so they open without a network."""

from __future__ import annotations

import json
from functools import cache, lru_cache
from pathlib import Path

import numpy as np

from .analysis import analyse
from .gpx import parse_gpx

HERE = Path(__file__).resolve().parent / "trail_data"
RAW = Path(__file__).resolve().parents[1] / "data" / "raw"

# slug, source file, name, place
TRAILS = (
    ("5-lakes", "COURSE_79335750.gpx", "5 Lakes Walk", "Zermatt, Switzerland"),
    ("sorapis", "Lago di sorapis.gpx", "Lago di Sorapis", "Dolomites, Italy"),
    ("nanos", "Nanos hike.GPX", "Nanos ridge", "Vipava, Slovenia"),
    ("tros-marets", "GPX Adventures - Trôs Marets.gpx", "Trôs Marets", "Malmedy, Belgium"),
    ("vipava", "Otlica.GPX", "Vipava evening walk", "Vipava, Slovenia"),
)


def build() -> list[Path]:
    """Analyse the source files again. Run this after changing the analysis."""

    HERE.mkdir(exist_ok=True)
    written = []
    for slug, file_name, name, place in TRAILS:
        result = analyse(parse_gpx((RAW / file_name).read_bytes(), file_name), "file")
        result |= {"name": name, "place": place, "slug": slug}
        path = HERE / f"{slug}.json"
        path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        written.append(path)
    return written


@cache
def trail(slug: str) -> dict | None:
    if slug not in {entry[0] for entry in TRAILS}:
        return None
    return json.loads((HERE / f"{slug}.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def listing() -> list[dict]:
    """Short entries for the start page, each with a coarse outline of its profile."""

    entries = []
    for slug, *_ in TRAILS:
        data = trail(slug)
        d, ele = np.array(data["points"]["d"]), np.array(data["points"]["ele"])
        outline = np.interp(np.linspace(0, d[-1], 48), d, ele)
        entries.append(
            {
                "slug": slug,
                "name": data["name"],
                "place": data["place"],
                "summary": data["summary"],
                "effort": data["effort"],
                "outline": np.round(outline).astype(int).tolist(),
            }
        )
    return entries
