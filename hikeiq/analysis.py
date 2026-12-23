"""Turn a route into the facts a hiker plans with.

Everything here describes the route. Anything that depends on the person (pace, weight, breaks,
start time) is worked out in the browser from the arrays this module returns.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Literal

import numpy as np

from .elevation import ElevationUnavailable, sample
from .gpx import Route, RouteError, Segment

ElevationChoice = Literal["auto", "file", "model"]

EARTH_RADIUS_M = 6_371_008.8
MAX_LENGTH_M = 500_000
STEP_M = 10.0
MAX_SAMPLES = 2_500

# GPS and barometer readings jitter by a few metres, which adds up to climbs nobody walked. The
# profile is smoothed over this distance, and a rise or dip only counts once it passes the threshold.
SMOOTH_M = 30.0
NOISE_M = 5.0

# Slope is measured along the path over this distance.
GRADE_WINDOW_M = 100.0

# Edges of the steepness bands, in percent. The last band has no upper edge.
GRADE_EDGES = (5, 10, 20, 30)

# Minutes per kilometre against slope, in tenths (1.0 is 10 %). Schweizer Wanderwege formula as
# published in swisstopo's map viewer: github.com/geoadmin/web-mapviewer,
# packages/geoadmin-elevation-profile/src/utils.ts
SWISS_TIME = (
    14.271, 3.6991, 2.5922, -1.4384, 0.32105, 0.81542, -0.090261, -0.20757,
    0.010192, 0.028588, -0.00057466, -0.0021842, 1.5176e-5, 8.6894e-5, -1.3584e-7, -1.4026e-6,
)  # fmt: skip

# Shenandoah National Park's rating: nps.gov/shen/planyourvisit/how-to-determine-hiking-difficulty.htm
EFFORT_LEVELS = ((50, "Easy"), (100, "Moderate"), (150, "Demanding"), (200, "Strenuous"))
EFFORT_TOP = "Very strenuous"


def haversine_m(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_M * np.arcsin(np.minimum(1.0, np.sqrt(a)))


def minutes_per_km(grade_percent: np.ndarray) -> np.ndarray:
    """Walking time for one kilometre at a given slope, uphill positive."""

    s = np.asarray(grade_percent, dtype=float) / 10.0
    inside = np.polynomial.polynomial.polyval(np.clip(s, -4, 4), SWISS_TIME)
    # Past 40 % the published formula stops; swisstopo carries on in a straight line.
    return np.where(s >= 4, 17 * s, np.where(s <= -4, -9 * s, inside))


def effort_rating(distance_m: float, ascent_m: float) -> tuple[float, str]:
    rating = float(np.sqrt(ascent_m * 3.28084 * 2 * distance_m / 1609.344))
    for limit, label in EFFORT_LEVELS:
        if rating < limit:
            return rating, label
    return rating, EFFORT_TOP


def _smooth(values: np.ndarray, step_m: float, sigma_m: float) -> np.ndarray:
    """Gaussian smoothing that keeps the end points and straight slopes where they are."""

    radius = min(int(np.ceil(3 * sigma_m / step_m)), len(values) - 1)
    if radius < 1 or sigma_m <= 0:
        return values.copy()
    offsets = np.arange(-radius, radius + 1) * step_m
    kernel = np.exp(-0.5 * (offsets / sigma_m) ** 2)
    kernel /= kernel.sum()
    before = 2 * values[0] - values[radius:0:-1]
    after = 2 * values[-1] - values[-2 : -radius - 2 : -1]
    return np.convolve(np.concatenate([before, values, after]), kernel, mode="valid")


def turning_points(ele: np.ndarray, threshold: float) -> list[int]:
    """Indices where the profile really turns: every leg between two of them is at least `threshold` high."""

    turns = [0]
    low = high = 0
    direction = 0
    for i in range(1, len(ele)):
        if ele[i] > ele[high]:
            high = i
        if ele[i] < ele[low]:
            low = i
        if direction >= 0 and ele[high] - ele[i] >= threshold:
            if high != turns[-1]:
                turns.append(high)
            direction, low = -1, i
            high = i
        elif direction <= 0 and ele[i] - ele[low] >= threshold:
            if low != turns[-1]:
                turns.append(low)
            direction, high = 1, i
            low = i
    last = high if direction > 0 else low if direction < 0 else len(ele) - 1
    if last != turns[-1]:
        turns.append(last)
    if turns[-1] != len(ele) - 1:
        turns.append(len(ele) - 1)
    return turns


def _cumulative_climb(ele: np.ndarray, turns: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Running totals of ascent and descent along the route."""

    up, down = np.zeros(len(ele)), np.zeros(len(ele))
    for a, b in zip(turns, turns[1:]):
        leg = ele[a : b + 1]
        if leg[-1] >= leg[0]:
            gained = np.minimum(np.maximum.accumulate(leg), leg[-1]) - leg[0]
            up[a : b + 1] = up[a] + gained
            down[a : b + 1] = down[a]
        else:
            lost = leg[0] - np.maximum(np.minimum.accumulate(leg), leg[-1])
            down[a : b + 1] = down[a] + lost
            up[a : b + 1] = up[a]
    return up, down


@dataclass
class _Line:
    """The route resampled at an even spacing, with pauses between separate recordings left out."""

    d: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    ele: np.ndarray  # as given in the file, NaN where missing
    breaks: list[int]  # first sample after each gap
    gap_m: float


def _drop_unsettled(d: np.ndarray, ele: np.ndarray) -> np.ndarray:
    """Blank out heights at either end that change faster than the ground can.

    Watches often start with a stale barometer reading and correct it over the first minute, which
    shows up as a cliff at the trailhead.
    """

    known = np.nonzero(np.isfinite(ele))[0]
    if len(known) < 10:
        return ele
    ele = ele.copy()
    for ends_first in (True, False):
        gone = d if ends_first else d[-1] - d
        order = known if ends_first else known[::-1]
        near = order[gone[order] <= 200]
        last_bad = None
        for i in near:
            ahead = order[(gone[order] >= gone[i] + 25) & (gone[order] <= gone[i] + 60)]
            if len(ahead) and abs(ele[ahead[0]] - ele[i]) > gone[ahead[0]] - gone[i]:
                last_bad = ahead[0]
        if last_bad is not None:
            ele[gone < gone[last_bad]] = np.nan
    return ele


def _resample(segments: list[Segment], settled: bool = False) -> _Line:
    tracks = []
    for segment in segments:
        lat, lon, ele = segment.lat, segment.lon, segment.ele
        # Unwrapped so that a line across the 180th meridian stays continuous.
        lon = np.degrees(np.unwrap(np.radians(lon)))
        if segment.dist is None:
            d = np.concatenate([[0.0], np.cumsum(haversine_m(lat[:-1], lon[:-1], lat[1:], lon[1:]))])
        else:
            d = segment.dist - segment.dist[0]
        keep = np.concatenate([[True], np.diff(d) > 0.05])
        d, lat, lon, ele = d[keep], lat[keep], lon[keep], ele[keep]
        if len(d) < 2:
            continue
        tracks.append((d, lat, lon, ele if settled else _drop_unsettled(d, ele)))
    total = sum(track[0][-1] for track in tracks)
    if total < 100:
        raise RouteError("This route is shorter than 100 metres, which is too short to analyse.")
    if total > MAX_LENGTH_M:
        raise RouteError("This route is longer than 500 km. Split it into days and open one at a time.")

    step = max(STEP_M, total / MAX_SAMPLES)
    parts, breaks, offset, gap, previous = [], [], 0.0, 0.0, None
    for d, lat, lon, ele in tracks:
        count = max(2, int(round(d[-1] / step)) + 1)
        at = np.linspace(0, d[-1], count)
        known = np.isfinite(ele)
        # Enough recorded heights to trust the profile between them, or none at all.
        heights = np.interp(at, d[known], ele[known]) if known.mean() >= 0.8 else np.full(count, np.nan)
        part = (at + offset, np.interp(at, d, lat), (np.interp(at, d, lon) + 180) % 360 - 180, heights)
        if previous is not None:
            gap += float(haversine_m(previous[0], previous[1], part[1][0], part[2][0]))
            breaks.append(sum(len(p[0]) for p in parts))
        previous = (part[1][-1], part[2][-1])
        parts.append(part)
        offset += d[-1]
    d, lat, lon, ele = (np.concatenate(column) for column in zip(*parts))
    return _Line(d, lat, lon, ele, breaks, gap)


def _grades(d: np.ndarray, ele: np.ndarray, window_m: float) -> np.ndarray:
    """Slope in percent at each sample, measured over a window centred on it."""

    a = np.clip(d - window_m / 2, d[0], d[-1])
    b = np.clip(d + window_m / 2, d[0], d[-1])
    return (np.interp(b, d, ele) - np.interp(a, d, ele)) / np.maximum(b - a, 1e-6) * 100


def _shape(line: _Line) -> Literal["loop", "there-and-back", "one-way"]:
    ends = float(haversine_m(line.lat[0], line.lon[0], line.lat[-1], line.lon[-1]))
    if ends > max(150.0, 0.03 * line.d[-1]):
        return "one-way"
    # On the way back along the same path, the sample at distance x from the end sits on top of the
    # one at distance x from the start.
    at = np.linspace(0.05, 0.45, 25) * line.d[-1]
    out = np.interp(at, line.d, line.lat), np.interp(at, line.d, line.lon)
    far = [haversine_m(la, lo, line.lat, line.lon)[line.d > line.d[-1] / 2].min() for la, lo in zip(*out)]
    return "there-and-back" if np.median(far) < 40 else "loop"


def _split_climb(d: np.ndarray, ele: np.ndarray, a: int, b: int) -> list[tuple[int, int]]:
    """Cut a long rise where it gets clearly steeper, so a hard last hour is not averaged away."""

    length, gain = d[b] - d[a], ele[b] - ele[a]
    if length < 3000 or gain < 100:
        return [(a, b)]
    # Height above the straight line from foot to top. It falls where the climb is gentler than its
    # average and rises where it is steeper, so the steep part runs from its low to its high.
    lead = ele[a : b + 1] - ele[a] - gain / length * (d[a : b + 1] - d[a])
    i = a + int(np.argmin(lead))
    j = i + int(np.argmax(lead[i - a :]))
    steeper = (ele[j] - ele[i]) / max(d[j] - d[i], 1.0) >= 1.3 * gain / length
    if not steeper or ele[j] - ele[i] < 0.3 * gain:
        return [(a, b)]
    before = _split_climb(d, ele, a, i) if i > a else []
    after = _split_climb(d, ele, j, b) if j < b else []
    return [*before, (i, j), *after]


def _climbs(d, ele, up, minutes) -> list[dict]:
    """The climbs worth naming: at least 40 m, with small dips on the way up ignored."""

    relief = float(ele.max() - ele.min())
    turns = turning_points(ele, float(np.clip(relief * 0.08, 15, 40)))
    rises = [part for a, b in zip(turns, turns[1:]) if ele[b] - ele[a] >= 40 for part in _split_climb(d, ele, a, b)]
    climbs = []
    for a, b in rises:
        gain = float(ele[b] - ele[a])
        if gain < 40:
            continue
        # Trim the flat run-in and run-out so the climb starts where the ground starts to rise.
        a = a + int(np.searchsorted(ele[a : b + 1] > ele[a] + 0.015 * gain, True))
        inside = np.nonzero(ele[a : b + 1] < ele[b] - 0.015 * gain)[0]
        b = a + int(inside[-1]) + 1 if len(inside) else b
        length = float(d[b] - d[a])
        gain = float(ele[b] - ele[a])
        if length < 50 or gain / length < 0.03:
            continue
        steepest = _grades(d[a : b + 1], ele[a : b + 1], min(GRADE_WINDOW_M, length)).max()
        climbs.append(
            {
                "from": int(a),
                "to": int(b),
                "gain_m": round(float(up[b] - up[a])),
                "length_m": round(length),
                "grade": round(gain / length * 100, 1),
                "steepest": round(float(steepest), 1),
                "minutes": round(float(minutes[b] - minutes[a]), 1),
            }
        )
    return climbs


def _recording(segments: list[Segment]) -> dict | None:
    """How long the recorded walk took, when the file carries believable times."""

    times = np.concatenate([segment.time for segment in segments])
    if not np.isfinite(times).all() or times[-1] - times[0] < 300 or (np.diff(times) < 0).any():
        return None
    # Devices log on whole seconds. Planned courses carry computed times with odd fractions, which
    # say nothing about anyone's walk.
    ticks = np.diff(times)
    if np.mean(np.abs(ticks - np.round(ticks)) < 0.02) < 0.9:
        return None
    moving = 0.0
    for segment in segments:
        dt = np.diff(segment.time)
        moved = haversine_m(segment.lat[:-1], segment.lon[:-1], segment.lat[1:], segment.lon[1:])
        t = np.concatenate([[0.0], np.cumsum(dt)])
        d = np.concatenate([[0.0], np.cumsum(moved)])
        # Speed over 30 s, because a single GPS fix wanders while you stand still.
        at = np.arange(0, t[-1], 10.0)
        covered = np.interp(at + 30, t, d) - np.interp(at, t, d)
        speed = covered / np.maximum(np.minimum(at + 30, t[-1]) - at, 1)
        moving += 10.0 * float((speed > 0.3).sum())
    if not moving:
        return None
    return {
        "started": datetime.fromtimestamp(times[0], timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "total_minutes": round(float(times[-1] - times[0]) / 60, 1),
        "moving_minutes": round(float(min(moving, times[-1] - times[0])) / 60, 1),
    }


def analyse(
    route: Route,
    elevation: ElevationChoice = "auto",
    height_at: Callable[[np.ndarray, np.ndarray], np.ndarray] = sample,
    settled: bool = False,
) -> dict:
    """Work out everything the route page shows. The result is plain JSON data.

    `settled` marks heights that already went through this function once, as when a saved route is
    turned around. They are used as they are, so both directions agree to the metre.
    """

    line = _resample(route.segments, settled)
    recorded = bool(np.isfinite(line.ele).all()) and float(np.ptp(line.ele)) > 0
    source = elevation if elevation != "auto" else "file" if recorded else "model"
    if source == "file" and not recorded:
        raise RouteError("This file has no heights in it, so only the elevation model can be used.")
    if source == "model":
        try:
            raw = np.asarray(height_at(line.lat, line.lon), dtype=float)
        except ElevationUnavailable as error:
            if elevation == "model" and recorded:
                raise RouteError(
                    "The elevation model could not be reached. The heights in your file still work."
                ) from error
            raise RouteError(
                "The elevation service could not be reached, and this route has no heights of its own. "
                "Try again in a few minutes."
            ) from error
    else:
        raw = line.ele

    d, step = line.d, float(np.median(np.diff(line.d)))
    ele = np.empty_like(raw)
    starts = [0, *line.breaks, len(raw)]
    for a, b in zip(starts, starts[1:]):
        ele[a:b] = raw[a:b] if settled else _smooth(raw[a:b], step, SMOOTH_M)

    up, down, grade = np.zeros_like(ele), np.zeros_like(ele), np.zeros_like(ele)
    for a, b in zip(starts, starts[1:]):
        part_up, part_down = _cumulative_climb(ele[a:b], turning_points(ele[a:b], NOISE_M))
        up[a:b] = part_up + (up[a - 1] if a else 0)
        down[a:b] = part_down + (down[a - 1] if a else 0)
        grade[a:b] = _grades(d[a:b], ele[a:b], GRADE_WINDOW_M)

    lengths = np.diff(d)
    between = (grade[:-1] + grade[1:]) / 2
    minutes = np.concatenate([[0.0], np.cumsum(lengths / 1000 * minutes_per_km(between))])

    distance, ascent, descent = float(d[-1]), float(up[-1]), float(down[-1])
    rating, label = effort_rating(distance, ascent)

    edges = np.array(GRADE_EDGES)
    band = np.digitize(np.abs(between), edges)
    rising = between >= 0
    bands = [
        {
            "from": 0 if i == 0 else int(edges[i - 1]),
            "to": int(edges[i]) if i < len(edges) else None,
            "up_m": round(float(lengths[(band == i) & rising].sum())),
            "down_m": round(float(lengths[(band == i) & ~rising].sum())),
        }
        for i in range(len(edges) + 1)
    ]

    waypoints = []
    for point in route.waypoints:
        away = haversine_m(point.lat, point.lon, line.lat, line.lon)
        nearest = int(np.argmin(away))
        if away[nearest] <= 250:
            waypoints.append(
                {"name": point.name, "lat": round(point.lat, 6), "lon": round(point.lon, 6), "at": nearest}
            )

    shape = _shape(line)
    # A loop ends where it began, so any height difference between the two is the instrument drifting.
    drift = abs(float(ele[-1] - ele[0])) if source == "file" and shape != "one-way" else 0.0

    high, low = int(np.argmax(ele)), int(np.argmin(ele))
    return {
        "name": route.name,
        "kind": route.kind,
        "elevation": {"source": source, "recorded": recorded, "drift_m": round(drift)},
        "summary": {
            "distance_m": round(distance),
            "ascent_m": round(ascent),
            "descent_m": round(descent),
            "highest_m": round(float(ele[high])),
            "lowest_m": round(float(ele[low])),
            "highest_at": high,
            "lowest_at": low,
            "minutes": round(float(minutes[-1]), 1),
            "shape": shape,
            "steepest_up": {"grade": round(float(grade.max()), 1), "at": int(np.argmax(grade))},
            "steepest_down": {"grade": round(float(grade.min()), 1), "at": int(np.argmin(grade))},
            "gap_m": round(line.gap_m),
        },
        "effort": {"rating": round(rating), "label": label},
        "climbs": _climbs(d, ele, up, minutes),
        "steepness": bands,
        "recording": _recording(route.segments),
        "waypoints": sorted(waypoints, key=lambda w: w["at"]),
        "breaks": line.breaks,
        "points": {
            "d": np.round(d, 1).tolist(),
            "lat": np.round(line.lat, 6).tolist(),
            "lon": np.round(line.lon, 6).tolist(),
            "ele": np.round(ele, 1).tolist(),
            "grade": np.round(grade, 1).tolist(),
            "up": np.round(up, 1).tolist(),
            "down": np.round(down, 1).tolist(),
            "min": np.round(minutes, 2).tolist(),
        },
    }
