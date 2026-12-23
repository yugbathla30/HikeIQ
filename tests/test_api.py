import csv
import gzip

import pytest
from conftest import gpx, north
from fastapi.testclient import TestClient

from hikeiq import __main__ as cli
from hikeiq import analysis, trails
from hikeiq.api import app

client = TestClient(app, raise_server_exceptions=False)


def upload(data, name="walk.gpx", **form):
    return client.post("/api/analyse", files={"file": (name, data, "application/gpx+xml")}, data=form)


def test_example_routes_open_and_agree_with_their_listing():
    listing = client.get("/api/trails").json()
    assert len(listing) == len(trails.TRAILS)
    for entry in listing:
        full = client.get(f"/api/trails/{entry['slug']}").json()
        assert full["summary"] == entry["summary"]
        lengths = {len(column) for column in full["points"].values()}
        assert len(lengths) == 1
    assert client.get("/api/trails/nowhere").status_code == 404


def test_bundled_results_are_up_to_date():
    """Fails when the analysis changed but `python -m hikeiq build-trails` was not run."""

    slug, file_name, name, _ = trails.TRAILS[3]
    fresh = analysis.analyse(trails.parse_gpx((trails.RAW / file_name).read_bytes(), file_name), "file")
    assert fresh["summary"] == trails.trail(slug)["summary"]


def test_upload(hill):
    body = upload(gpx(hill, name="Test hill")).json()
    assert body["name"] == "Test hill"
    assert body["summary"]["distance_m"] == pytest.approx(6000, abs=20)


def test_upload_errors_are_plain_sentences():
    bad = upload(b"hello")
    assert bad.status_code == 422
    assert "not readable as GPX" in bad.json()["error"]
    assert upload(gpx(north(500, lambda d: 1)), elevation="wrong").status_code == 422
    assert client.post("/api/analyse").json()["error"]


def test_oversized_upload(monkeypatch):
    monkeypatch.setattr("hikeiq.api.MAX_FILE_BYTES", 100)
    assert upload(b"x" * 101).status_code == 413


def test_zipped_upload(hill, monkeypatch):
    assert upload(gzip.compress(gpx(hill, name="Zipped"))).json()["name"] == "Zipped"
    assert "damaged" in upload(b"\x1f\x8bnonsense").json()["error"]
    monkeypatch.setattr("hikeiq.api.MAX_FILE_BYTES", 10_000)
    assert upload(gzip.compress(b" " * 5_000_000)).status_code == 413, "a small file that unpacks to a huge one"


def test_points_with_heights():
    points = [[46 + i / 1000, 8] for i in range(30)]
    body = {"name": "Back", "points": points, "elevations": [500 + 5 * i for i in range(30)]}
    result = client.post("/api/analyse/points", json=body).json()
    assert result["elevation"]["source"] == "file"
    assert result["summary"]["ascent_m"] == pytest.approx(145, abs=5)
    body["elevations"].pop()
    assert client.post("/api/analyse/points", json=body).status_code == 422
    assert client.post("/api/analyse/points", json={"points": [[99, 0], [0, 0]]}).status_code == 422


def test_a_saved_route_turned_around_agrees_to_the_metre():
    there = client.get("/api/trails/sorapis").json()
    column = there["points"]
    body = {
        "name": "Back",
        "points": list(zip(column["lat"], column["lon"]))[::-1],
        "elevations": column["ele"][::-1],
        "distances": [column["d"][-1] - d for d in column["d"][::-1]],
        "settled": True,
    }
    back = client.post("/api/analyse/points", json=body).json()["summary"]
    out = there["summary"]
    assert back["distance_m"] == pytest.approx(out["distance_m"], abs=3)
    assert back["ascent_m"] == pytest.approx(out["descent_m"], abs=1)
    assert back["descent_m"] == pytest.approx(out["ascent_m"], abs=1)
    assert back["minutes"] != out["minutes"]


def test_unknown_api_path_is_json():
    answer = client.get("/api/nothing")
    assert answer.status_code == 404 and answer.json()["error"]


def test_security_headers():
    headers = client.get("/api/health").headers
    assert "default-src 'self'" in headers["content-security-policy"]
    assert headers["x-content-type-options"] == "nosniff"


def test_path_traversal_is_refused():
    answer = client.get("/..%2f..%2frequirements.txt")
    assert "fastapi" not in answer.text


def test_cli_analyse_and_elevation(tmp_path, capsys, monkeypatch, hill):
    route = tmp_path / "hill.gpx"
    route.write_bytes(gpx(hill))
    assert cli.main(["analyse", str(route)]) == 0
    assert "6.0 km" in capsys.readouterr().out
    assert cli.main(["analyse", str(tmp_path / "missing.gpx")]) == 1

    source, target = tmp_path / "in.csv", tmp_path / "out.csv"
    source.write_text("location,latitude,longitude\nA,46.5,8.5\nB,,\nC,95,8\n")
    monkeypatch.setattr(cli, "sample", lambda lat, lon: lat * 10)
    assert cli.main(["elevation", str(source), "-o", str(target)]) == 0
    rows = list(csv.DictReader(target.open()))
    assert [row["elevation_m"] for row in rows] == ["465.0", "", ""]
