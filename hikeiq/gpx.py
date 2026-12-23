"""Read GPX files into plain arrays."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from xml.etree.ElementTree import Element, ParseError

import numpy as np
from defusedxml import DefusedXmlException
from defusedxml import ElementTree as SafeET

MAX_POINTS = 200_000


class RouteError(ValueError):
    """The route cannot be analysed. The message is written for the person who opened the file."""


@dataclass(frozen=True)
class Segment:
    """One unbroken stretch of a route. Missing elevations and times are NaN."""

    lat: np.ndarray
    lon: np.ndarray
    ele: np.ndarray
    time: np.ndarray
    dist: np.ndarray | None = None  # metres along the route, when already measured

    def __len__(self) -> int:
        return len(self.lat)


@dataclass(frozen=True)
class Waypoint:
    lat: float
    lon: float
    name: str


@dataclass(frozen=True)
class Route:
    name: str
    segments: list[Segment]
    waypoints: list[Waypoint] = field(default_factory=list)
    kind: str = "track"  # "track", "route" or "drawn"


def _local(element: Element) -> str:
    tag = element.tag
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _children(element: Element, name: str) -> list[Element]:
    return [child for child in element if _local(child) == name]


def _text(element: Element, name: str) -> str | None:
    for child in _children(element, name):
        if child.text and child.text.strip():
            return child.text.strip()
    return None


def _number(text: str | None) -> float:
    if text is None:
        return float("nan")
    try:
        value = float(text)
    except ValueError:
        return float("nan")
    return value if np.isfinite(value) else float("nan")


def _timestamp(text: str | None) -> float:
    if text is None:
        return float("nan")
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return float("nan")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def _segment(points: list[Element]) -> Segment | None:
    rows = []
    for point in points:
        lat, lon = _number(point.get("lat")), _number(point.get("lon"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        rows.append((lat, lon, _number(_text(point, "ele")), _timestamp(_text(point, "time"))))
    if len(rows) < 2:
        return None
    lat, lon, ele, time = np.array(rows, dtype=float).T
    return Segment(lat, lon, ele, time)


def _route_name(root: Element, tracks: list[Element], fallback: str) -> str:
    """The track's own name, then the file's. Never the author's name, which also sits in <metadata>."""

    for track in tracks:
        if name := _text(track, "name"):
            return name
    for metadata in _children(root, "metadata"):
        if name := _text(metadata, "name"):
            return name
    return _text(root, "name") or fallback


def parse_gpx(data: bytes, file_name: str = "") -> Route:
    """Read the tracks of a GPX file, or its planned routes when it has no track."""

    if not data.strip():
        raise RouteError("This file is empty.")
    try:
        root = SafeET.fromstring(data)
    except (ParseError, DefusedXmlException, ValueError) as error:
        raise RouteError("This file is not readable as GPX. Export it again as a .gpx file and retry.") from error
    if _local(root) != "gpx":
        raise RouteError("This is an XML file, but not a GPX route. Export it again as a .gpx file and retry.")

    stem = file_name.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    stem = stem.rsplit(".", 1)[0].replace("_", " ").strip()
    fallback = stem or "Unnamed route"

    tracks = _children(root, "trk")
    segments = [
        segment
        for track in tracks
        for trkseg in _children(track, "trkseg")
        if (segment := _segment(_children(trkseg, "trkpt")))
    ]
    kind = "track"
    if not segments:
        tracks = _children(root, "rte")
        segments = [segment for route in tracks if (segment := _segment(_children(route, "rtept")))]
        kind = "route"
    if not segments:
        raise RouteError("This GPX file has no track or route in it, only single points or nothing at all.")
    if sum(len(segment) for segment in segments) > MAX_POINTS:
        raise RouteError(f"This file has more than {MAX_POINTS:,} points. Split it into separate days and retry.")

    waypoints = []
    for element in _children(root, "wpt")[:200]:
        lat, lon, name = _number(element.get("lat")), _number(element.get("lon")), _text(element, "name")
        if name and -90 <= lat <= 90 and -180 <= lon <= 180:
            waypoints.append(Waypoint(lat, lon, name[:80]))

    return Route(_route_name(root, tracks, fallback)[:120], segments, waypoints, kind)


def route_from_points(
    name: str,
    points: list[tuple[float, float]],
    elevations: list[float] | None = None,
    breaks: list[int] | None = None,
    distances: list[float] | None = None,
) -> Route:
    """Build a route from coordinates, for lines drawn on the map and for saved routes turned around.

    `breaks` holds the index of the first point after each gap in the recording. `distances` keeps
    the length measured on the original track, whose bends are finer than these points show.
    """

    lat, lon = np.array(points, dtype=float).T
    missing = np.full(len(lat), np.nan)
    ele = np.array(elevations, dtype=float) if elevations else missing
    edges = [0, *sorted({b for b in breaks or [] if 0 < b < len(lat)}), len(lat)]
    dist = np.array(distances, dtype=float) if distances else None
    if dist is not None and (np.diff(dist) < 0).any():
        raise RouteError("Distances along a route can only grow.")
    segments = [
        Segment(lat[a:b], lon[a:b], ele[a:b], missing[a:b], None if dist is None else dist[a:b])
        for a, b in zip(edges, edges[1:])
        if b - a > 1
    ]
    if not segments:
        raise RouteError("A route needs at least two points.")
    return Route(name.strip()[:120] or "Drawn route", segments, kind="drawn")
