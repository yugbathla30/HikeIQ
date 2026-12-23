import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import pytest
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

from hikeiq import elevation


def test_square_names_use_the_south_west_corner():
    url = elevation.square_url("https://host", 10, -34, 18)
    assert url == ("https://host/Copernicus_DSM_COG_10_S34_00_E018_00_DEM/Copernicus_DSM_COG_10_S34_00_E018_00_DEM.tif")
    assert "N39_00_W105_00" in elevation.square_url("", 10, 39, -105)


def plane(size, south, west, base):
    """A tilted plane: rises 1000 m from west to east and 2000 m from south to north."""

    step = 1 / size
    transform = from_origin(west - step / 2, south + 1 + step / 2, step, step)
    cols, rows = np.meshgrid(np.arange(size), np.arange(size))
    data = base + 1000 * cols * step + 2000 * (1 - rows * step)
    profile = dict(driver="GTiff", width=size, height=size, count=1, dtype="float32", crs="EPSG:4326",
                   transform=transform, tiled=True, blockxsize=256, blockysize=256, compress="deflate")  # fmt: skip
    with MemoryFile() as memory:
        with memory.open(**profile) as target:
            target.write(data.astype("float32"), 1)
        return memory.read()


class Server(ThreadingHTTPServer):
    files: dict
    sent = 0
    broken = False


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def _reply(self, body):
        data = self.server.files.get(self.path)
        if self.server.broken or data is None:
            self.send_response(503 if self.server.broken else 404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        start, end, status = 0, len(data) - 1, 200
        if ranged := self.headers.get("Range"):
            first, _, last = ranged.removeprefix("bytes=").partition("-")
            start, end, status = int(first), min(int(last or end), end), 206
        self.send_response(status)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}")
        self.end_headers()
        if body:
            self.wfile.write(data[start : end + 1])
            self.server.sent += end - start + 1

    def do_GET(self):
        self._reply(True)

    def do_HEAD(self):
        self._reply(False)


@pytest.fixture
def dem(monkeypatch):
    server = Server(("127.0.0.1", 0), Handler)
    server.files = {
        elevation.square_url("", 10, 46, 8): plane(3600, 46, 8, 100),
        elevation.square_url("", 30, 40, 44): plane(1200, 40, 44, 900),
    }
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(elevation, "BASE_30M", base)
    monkeypatch.setattr(elevation, "BASE_90M", base)
    for name in ("no_proxy", "NO_PROXY"):
        monkeypatch.setenv(name, "127.0.0.1")
    elevation._square.cache_clear()
    elevation._block.cache_clear()
    yield server
    server.shutdown()
    elevation._square.cache_clear()
    elevation._block.cache_clear()


def test_reads_interpolated_heights_from_a_small_window(dem):
    lat, lon = np.array([46.25, 46.5, 46.50013]), np.array([8.5, 8.25, 8.25007])
    heights = elevation.sample(lat, lon)
    expected = 100 + 1000 * (lon - 8) + 2000 * (lat - 46)
    np.testing.assert_allclose(heights, expected, atol=0.5)
    size = len(dem.files[elevation.square_url("", 10, 46, 8)])
    assert dem.sent < size / 2, "only part of the file is downloaded"


def test_falls_back_to_90_m_then_to_the_sea(dem):
    heights = elevation.sample(np.array([40.5, 0.5]), np.array([44.5, -139.5]))
    np.testing.assert_allclose(heights, [900 + 500 + 1000, 0], atol=1)


def test_an_outage_is_an_error_and_is_not_remembered(dem):
    dem.broken = True
    with pytest.raises(elevation.ElevationUnavailable):
        elevation.sample(np.array([46.5]), np.array([8.5]))
    dem.broken = False
    assert elevation.sample(np.array([46.5]), np.array([8.5]))[0] == pytest.approx(1600, abs=1)


@pytest.mark.network
@pytest.mark.parametrize(
    ("place", "lat", "lon", "height", "within"),
    [
        ("Denver", 39.7392, -104.9903, 1609, 60),
        ("Kathmandu", 27.7172, 85.3240, 1300, 100),
        ("Sydney", -33.8568, 151.2153, 5, 60),
        ("Yerevan, 90 m model", 40.1792, 44.4991, 1000, 120),
        ("Pacific", 0.5, -139.5, 0, 0.1),
    ],
)
def test_known_places(place, lat, lon, height, within):
    assert elevation.sample(np.array([lat]), np.array([lon]))[0] == pytest.approx(height, abs=within)
