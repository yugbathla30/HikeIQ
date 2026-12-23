import math

import numpy as np
import pytest

M_PER_DEG = 111_195.08


def gpx(points, *, name=None, metadata="", times=None, segments=None, tag="trk"):
    """A GPX document from (lat, lon, ele) points."""

    def one(i, point):
        lat, lon, ele = point
        body = f"<ele>{ele}</ele>" if ele is not None else ""
        if times:
            body += f"<time>{times[i]}</time>"
        kind = "trkpt" if tag == "trk" else "rtept"
        return f'<{kind} lat="{lat}" lon="{lon}">{body}</{kind}>'

    title = f"<name>{name}</name>" if name else ""
    groups = segments or [points]
    if tag == "trk":
        body = "".join("<trkseg>" + "".join(one(i, p) for i, p in enumerate(g)) + "</trkseg>" for g in groups)
    else:
        body = "".join(one(i, p) for i, p in enumerate(points))
    return (
        '<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">'
        f"{metadata}<{tag}>{title}{body}</{tag}></gpx>"
    ).encode()


def north(length_m, height, step_m=10, lat=46.0, lon=8.0):
    """A straight line due north. `height` maps metres along the line to metres above sea level."""

    at = np.arange(0, length_m + step_m / 2, step_m)
    return [(lat + d / M_PER_DEG, lon, float(height(d))) for d in at]


@pytest.fixture
def hill():
    """Up 300 m over 3 km, then down 300 m over 3 km."""

    return north(6000, lambda d: 1000 + 300 - abs(d - 3000) / 10)


@pytest.fixture
def rng():
    return np.random.default_rng(7)


def close(value, target, share=0.03):
    return math.isclose(value, target, rel_tol=share)
