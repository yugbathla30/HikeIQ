import numpy as np
import pytest
from conftest import close, gpx, north

from hikeiq.analysis import analyse, effort_rating, minutes_per_km, turning_points
from hikeiq.elevation import ElevationUnavailable
from hikeiq.gpx import RouteError, parse_gpx, route_from_points


def run(points, **options):
    return analyse(parse_gpx(gpx(points)), **options)


def test_simple_hill(hill):
    facts = run(hill)["summary"]
    assert close(facts["distance_m"], 6000, 0.005)
    assert close(facts["ascent_m"], 300)
    assert close(facts["descent_m"], 300)
    assert facts["shape"] == "one-way"


def test_out_and_back_counts_both_ways(hill):
    there = hill[: len(hill) // 2 + 1]
    result = run(there + there[-2::-1])["summary"]
    assert close(result["distance_m"], 6000, 0.005)
    assert close(result["ascent_m"], result["descent_m"])
    assert result["shape"] == "there-and-back"


def test_loop_is_recognised():
    angle = np.linspace(0, 2 * np.pi, 400)
    points = [(46 + 0.01 * np.cos(a), 8 + 0.014 * np.sin(a), 500 + 100 * np.sin(a)) for a in angle]
    assert run(points)["summary"]["shape"] == "loop"


def test_sensor_noise_does_not_add_climbing(rng):
    """Adding up every small rise of this flat, noisy track gives hundreds of metres."""

    points = [(la, lo, e + rng.normal(0, 2)) for la, lo, e in north(8000, lambda d: 500, step_m=5)]
    naive = sum(max(0, b[2] - a[2]) for a, b in zip(points, points[1:]))
    assert naive > 800
    assert run(points)["summary"]["ascent_m"] < 40


def test_noise_leaves_a_real_climb_alone(rng, hill):
    noisy = [(la, lo, e + rng.normal(0, 1.5)) for la, lo, e in hill]
    assert close(run(noisy)["summary"]["ascent_m"], 300, 0.06)


def test_steepness_is_the_slope_of_the_trail(hill):
    result = run(hill)
    assert abs(result["summary"]["steepest_up"]["grade"] - 10) < 0.5
    total = sum(band["up_m"] + band["down_m"] for band in result["steepness"])
    assert close(total, 6000, 0.01), "every metre belongs to a band"


def test_climbs_survive_small_dips():
    def height(d):
        dip = -8 * np.exp(-(((d - 1500) / 60) ** 2))
        return 1000 + min(d, 3000) * 0.12 + dip

    climbs = run(north(5000, height))["climbs"]
    assert len(climbs) == 1
    assert close(climbs[0]["gain_m"], 360, 0.06)


def test_steep_end_of_a_long_climb_is_its_own_climb():
    def height(d):
        return 300 + 0.05 * min(d, 8000) + 0.2 * max(0, d - 8000)

    climbs = run(north(11000, height))["climbs"]
    assert len(climbs) == 2
    assert climbs[1]["grade"] == pytest.approx(20, abs=1)
    assert close(climbs[1]["gain_m"], 600, 0.05)

    even = run(north(9000, lambda d: 300 + 0.1 * d))["climbs"]
    assert len(even) == 1


def test_flat_route_has_no_climbs():
    result = run(north(3000, lambda d: 200 + np.sin(d / 300)))
    assert result["climbs"] == []
    assert result["effort"]["label"] == "Easy"


def test_gap_between_recordings_is_not_walked():
    first, second = north(1000, lambda d: 100 + d / 100), north(1000, lambda d: 100 + d / 100, lat=46.05)
    result = analyse(parse_gpx(gpx(None, segments=[first, second])))
    assert close(result["summary"]["distance_m"], 2000, 0.01)
    assert result["summary"]["gap_m"] > 4000
    assert len(result["breaks"]) == 1


def test_stale_barometer_at_the_start_is_ignored():
    def height(d):
        return 300 + 0.05 * d + max(0, 120 - 1.5 * d)

    result = run(north(4000, height))["summary"]
    assert result["descent_m"] < 5
    assert result["highest_m"] < 510


def test_swiss_time_formula():
    flat, up, down, wall = minutes_per_km(np.array([0, 10, -10, 50]))
    assert flat == pytest.approx(14.27, abs=0.01)  # 4.2 km/h
    assert up == pytest.approx(20.0, abs=0.3)
    assert down < flat
    assert wall == pytest.approx(85)
    slopes = np.linspace(0, 40, 50)
    assert (np.diff(minutes_per_km(slopes)) > 0).all()


def test_effort_matches_the_park_example():
    # nps.gov/shen: a 10-mile hike that gains 2,200 feet rates 209.8, very strenuous.
    rating, label = effort_rating(10 * 1609.344, 2200 / 3.28084)
    assert rating == pytest.approx(209.8, abs=0.1)
    assert label == "Very strenuous"


def test_turning_points_alternate(rng):
    ele = np.cumsum(rng.normal(0, 2, 2000))
    turns = turning_points(ele, 15)
    steps = np.diff(ele[turns])
    assert turns[0] == 0 and turns[-1] == len(ele) - 1
    assert (np.sign(steps[1:-1]) == -np.sign(steps[:-2])).all()
    assert (np.abs(steps[1:-1]) >= 15).all()


def test_model_is_used_when_the_file_has_no_heights():
    asked = []

    def model(lat, lon):
        asked.append(len(lat))
        return 1000 + (lat - 46) * 10_000

    route = route_from_points("Line", [(46.0, 8.0), (46.03, 8.0)])
    result = analyse(route, height_at=model)
    assert result["elevation"] == {"source": "model", "recorded": False, "drift_m": 0}
    assert close(result["summary"]["ascent_m"], 300)
    assert asked[0] > 300, "heights are read along the line, not only at its two ends"


def test_model_failure_is_reported_not_zeroed(hill):
    def down(lat, lon):
        raise ElevationUnavailable("no route to host")

    with pytest.raises(RouteError, match="could not be reached"):
        analyse(route_from_points("Line", [(46.0, 8.0), (46.03, 8.0)]), height_at=down)
    with pytest.raises(RouteError, match="heights in your file still work"):
        run(hill, elevation="model", height_at=down)
    assert run(hill, height_at=down)["elevation"]["source"] == "file"


def test_recorded_times():
    points = north(3000, lambda d: 100 + d / 100)
    stamps = [f"2026-05-01T{8 + i // 360:02d}:{i // 6 % 60:02d}:{i % 6 * 10:02d}Z" for i in range(len(points))]
    walked = analyse(parse_gpx(gpx(points, times=stamps)))["recording"]
    assert walked["total_minutes"] == 50
    assert walked["moving_minutes"] == pytest.approx(50, abs=1)

    planned = [s.replace("Z", f".{i * 37 % 1000:03d}Z") for i, s in enumerate(stamps)]
    assert analyse(parse_gpx(gpx(points, times=planned)))["recording"] is None


def test_too_short_and_too_long():
    with pytest.raises(RouteError, match="too short"):
        run(north(50, lambda d: 1))
    with pytest.raises(RouteError, match="longer than 500 km"):
        run([(0, 0, 0), (10, 0, 0)])


def test_route_across_the_date_line():
    result = analyse(route_from_points("Line", [(-17, 179.99), (-17, -179.99)], [0, 10]))
    assert result["summary"]["distance_m"] < 3000
    assert max(map(abs, result["points"]["lon"])) > 179.98
