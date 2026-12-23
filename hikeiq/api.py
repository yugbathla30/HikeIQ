"""The web service: route analysis under /api, and the built interface for everything else."""

from __future__ import annotations

import logging
import zlib
from pathlib import Path
from typing import Annotated, Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import __version__, trails
from .analysis import analyse
from .gpx import RouteError, parse_gpx, route_from_points

MAX_FILE_BYTES = 20 * 1024 * 1024
WEB = Path(__file__).resolve().parents[1] / "web" / "dist"

TILES = (
    "https://*.tile.opentopomap.org https://server.arcgisonline.com "
    "https://basemaps.cartocdn.com https://s3.amazonaws.com"
)
HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
        f"img-src 'self' data: blob: {TILES}; connect-src 'self' https://api.open-meteo.com "
        f"https://geocoding-api.open-meteo.com {TILES}; "
        "worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
    ),
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
}

log = logging.getLogger("hikeiq")
app = FastAPI(
    title="HikeIQ", version=__version__, docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json"
)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def add_headers(request: Request, call_next):
    response = await call_next(request)
    if not request.url.path.startswith("/api/docs"):
        for name, value in HEADERS.items():
            response.headers.setdefault(name, value)
    return response


def _problem(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


@app.exception_handler(RouteError)
async def route_problem(_: Request, error: RouteError) -> JSONResponse:
    return _problem(422, str(error))


@app.exception_handler(HTTPException)
async def http_problem(_: Request, error: HTTPException) -> JSONResponse:
    return _problem(error.status_code, str(error.detail))


@app.exception_handler(RequestValidationError)
async def invalid_problem(_: Request, error: RequestValidationError) -> JSONResponse:
    log.info("invalid request: %s", error.errors()[:3])
    return _problem(422, "The request is missing something or has a value out of range.")


@app.exception_handler(Exception)
async def unexpected_problem(_: Request, error: Exception) -> JSONResponse:
    log.exception("unexpected error", exc_info=error)
    return _problem(500, "Something went wrong on the server. Try again, and report the file if it keeps failing.")


class LinePoints(BaseModel):
    name: str = Field(default="", max_length=200)
    points: list[tuple[Annotated[float, Field(ge=-90, le=90)], Annotated[float, Field(ge=-180, le=180)]]] = Field(
        min_length=2, max_length=10_000
    )
    elevations: list[float] | None = Field(default=None, max_length=10_000)
    distances: list[float] | None = Field(default=None, max_length=10_000)
    breaks: list[int] = Field(default=[], max_length=1_000)
    settled: bool = False


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "version": __version__}


@app.get("/api/trails")
def list_trails() -> list[dict]:
    return trails.listing()


@app.get("/api/trails/{slug}")
def get_trail(slug: str) -> dict:
    found = trails.trail(slug)
    if found is None:
        raise HTTPException(404, "There is no example route with that address.")
    return found


def _unzip(data: bytes) -> bytes:
    """Unpack a gzipped upload, stopping just past the size limit however far it would expand."""

    try:
        return zlib.decompressobj(wbits=31).decompress(data, MAX_FILE_BYTES + 1)
    except zlib.error as error:
        raise RouteError("This file is damaged. Export it again and retry.") from error


@app.post("/api/analyse")
def analyse_file(
    file: Annotated[UploadFile, File()],
    elevation: Annotated[Literal["auto", "file", "model"], Form()] = "auto",
) -> dict:
    """Analyse an uploaded GPX file. The file is read into memory and never stored."""

    data = file.file.read(MAX_FILE_BYTES + 1)
    if data.startswith(b"\x1f\x8b"):
        data = _unzip(data)
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, "This file is larger than 20 MB. Export the route without photos or sensor data.")
    return analyse(parse_gpx(data, file.filename or ""), elevation)


@app.post("/api/analyse/points")
def analyse_points(line: LinePoints) -> dict:
    """Analyse coordinates: a line drawn on the map, or a saved route turned around."""

    for column in (line.elevations, line.distances):
        if column is not None and len(column) != len(line.points):
            raise HTTPException(422, "Send one elevation and one distance for every point, or none.")
    route = route_from_points(line.name, line.points, line.elevations, line.breaks, line.distances)
    return analyse(route, settled=line.settled and line.elevations is not None)


@app.get("/api/{path:path}", include_in_schema=False)
def unknown_api(path: str):
    raise HTTPException(404, f"There is no /api/{path}.")


@app.get("/{path:path}", include_in_schema=False)
def interface(path: str):
    """Serve the built interface. Unknown paths get index.html, because routing happens in the browser."""

    index = WEB / "index.html"
    if not index.is_file():
        return _problem(503, "The interface has not been built. Run `npm ci && npm run build` in web/.")
    wanted = (WEB / path).resolve()
    if path and wanted.is_file() and wanted.is_relative_to(WEB):
        # Vite puts a hash in every asset name, so those files can be cached for good.
        lasting = path.startswith("assets/")
        return FileResponse(
            wanted,
            headers={
                "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable" if lasting else "no-cache"
            },
        )
    if path.startswith("assets/"):
        raise HTTPException(404, "Not found.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
