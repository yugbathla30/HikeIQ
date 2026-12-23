"""Command line: `python -m hikeiq serve`, `analyse`, `elevation` and `build-trails`."""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np

from .analysis import analyse
from .elevation import ElevationUnavailable, sample
from .gpx import RouteError, parse_gpx


def _serve(args: argparse.Namespace) -> None:
    import uvicorn

    uvicorn.run("hikeiq.api:app", host=args.host, port=args.port, reload=args.reload)


def _analyse(args: argparse.Namespace) -> None:
    result = analyse(parse_gpx(args.gpx.read_bytes(), args.gpx.name), args.elevation)
    if args.json:
        json.dump(result, sys.stdout, ensure_ascii=False)
        return
    facts, effort = result["summary"], result["effort"]
    hours, minutes = divmod(round(facts["minutes"]), 60)
    print(result["name"])
    print(f"  Distance   {facts['distance_m'] / 1000:.1f} km ({facts['shape']})")
    print(f"  Ascent     {facts['ascent_m']} m")
    print(f"  Descent    {facts['descent_m']} m")
    print(f"  Heights    {facts['lowest_m']} to {facts['highest_m']} m")
    print(f"  Walking    {hours} h {minutes:02d} min without breaks")
    print(f"  Effort     {effort['label']} ({effort['rating']} on the Shenandoah scale)")
    for climb in result["climbs"]:
        start, length = result["points"]["d"][climb["from"]] / 1000, climb["length_m"] / 1000
        print(f"  Climb      km {start:.1f}: {climb['gain_m']} m over {length:.1f} km, {climb['grade']} %")


def _elevation(args: argparse.Namespace) -> None:
    with args.csv.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        rows, columns = list(reader), list(reader.fieldnames or [])
    if not {"latitude", "longitude"} <= set(columns):
        raise RouteError("The CSV needs a latitude and a longitude column.")
    valid, lat, lon = [], [], []
    for row in rows:
        try:
            la, lo = float(row["latitude"]), float(row["longitude"])
        except (TypeError, ValueError):
            continue
        if -90 <= la <= 90 and -180 <= lo <= 180:
            valid.append(row), lat.append(la), lon.append(lo)
    if valid:
        for row, height in zip(valid, sample(np.array(lat), np.array(lon))):
            row["elevation_m"] = f"{height:.1f}"
    with args.output.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, [*columns, *([] if "elevation_m" in columns else ["elevation_m"])])
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {args.output}: {len(valid)} of {len(rows)} rows have a height.")


def _build_trails(_: argparse.Namespace) -> None:
    from . import trails

    for path in trails.build():
        print(f"Wrote {path.name}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="hikeiq", description=__doc__)
    commands = parser.add_subparsers(required=True)

    serve = commands.add_parser("serve", help="run the web app")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--reload", action="store_true", help="restart when the Python code changes")
    serve.set_defaults(run=_serve)

    one = commands.add_parser("analyse", help="print the facts about one GPX file")
    one.add_argument("gpx", type=Path)
    one.add_argument("--elevation", choices=("auto", "file", "model"), default="auto")
    one.add_argument("--json", action="store_true", help="print everything as JSON")
    one.set_defaults(run=_analyse)

    heights = commands.add_parser("elevation", help="add heights to a CSV of coordinates")
    heights.add_argument("csv", type=Path)
    heights.add_argument("-o", "--output", type=Path, required=True)
    heights.set_defaults(run=_elevation)

    build = commands.add_parser("build-trails", help="analyse the bundled example routes again")
    build.set_defaults(run=_build_trails)

    args = parser.parse_args(argv)
    try:
        args.run(args)
    except (RouteError, ElevationUnavailable, OSError) as error:
        print(f"hikeiq: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
