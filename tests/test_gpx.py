import numpy as np
import pytest
from conftest import gpx, north

from hikeiq.gpx import RouteError, parse_gpx


def test_name_comes_from_the_track_not_the_author():
    metadata = "<metadata><name>File title</name><author><name>Polar</name></author></metadata>"
    points = north(500, lambda d: 100)
    assert parse_gpx(gpx(points, name="Ridge walk", metadata=metadata)).name == "Ridge walk"
    assert parse_gpx(gpx(points, metadata=metadata)).name == "File title"

    only_author = "<metadata><author><name>Polar</name></author></metadata>"
    assert parse_gpx(gpx(points, metadata=only_author), "my_evening hike.gpx").name == "my evening hike"


def test_repeated_places_are_kept():
    """The old parser dropped every revisited coordinate, which cut the way back off an out-and-back."""

    out = north(1000, lambda d: 100)
    route = parse_gpx(gpx(out + out[::-1]))
    assert len(route.segments[0]) == 2 * len(out)


def test_planned_routes_and_missing_heights():
    route = parse_gpx(gpx([(46, 8, None), (46.01, 8, None)], tag="rte"))
    assert route.kind == "route"
    assert np.isnan(route.segments[0].ele).all()


def test_gpx_without_namespace():
    data = b'<gpx><trk><trkseg><trkpt lat="1" lon="2"/><trkpt lat="1.01" lon="2"/></trkseg></trk></gpx>'
    assert len(parse_gpx(data).segments[0]) == 2


def test_unusable_coordinates_are_skipped():
    data = (
        b'<gpx><trk><trkseg><trkpt lat="1" lon="2"/><trkpt lat="999" lon="2"/><trkpt lon="2"/>'
        b'<trkpt lat="x" lon="2"/><trkpt lat="1.01" lon="2"><ele>high</ele></trkpt></trkseg></trk></gpx>'
    )
    assert len(parse_gpx(data).segments[0]) == 2


@pytest.mark.parametrize(
    ("data", "part"),
    [
        (b"", "empty"),
        (b"not xml", "not readable"),
        (b"<kml></kml>", "not a GPX"),
        (b"<gpx></gpx>", "no track or route"),
        (b'<gpx><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>', "no track or route"),
        (b'<!DOCTYPE g [<!ENTITY a "b">]><gpx>&a;</gpx>', "not readable"),
    ],
)
def test_bad_files_get_a_plain_message(data, part):
    with pytest.raises(RouteError, match=part):
        parse_gpx(data)
