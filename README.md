# HikeIQ

HikeIQ reads a GPX hiking route and works out how long it takes to walk, where the climbs and steep parts are, how demanding it is, and whether the walk ends before dark. It is a FastAPI service that does the terrain analysis and a React client that does the planning.

**Live app:** [hike-iq.vercel.app](https://hike-iq.vercel.app)

[![Start page with five example routes on a signpost](web/public/share.jpg)](https://hike-iq.vercel.app)

**Contents:** [Overview](#overview) · [Architecture](#system-architecture) · [Core logic](#core-logic-and-algorithms) · [Repository](#repository-structure) · [Stack](#tech-stack) · [Data, API and CLI](#data-model-api-and-cli) · [Decisions](#engineering-decisions-and-trade-offs) · [Setup](#setup-configuration-and-usage) · [Deployment](#deployment) · [Debugging and extending](#debugging-and-extending) · [Testing](#testing-and-verification) · [Limitations](#known-limitations-and-future-work)

## Overview

A GPX file is a list of coordinates, often with noisy heights. It does not say how long the walk takes or where it gets hard. HikeIQ turns that list into an evenly spaced profile and derives planning figures from it.

- **Input:** GPX tracks (`trk`) and planned routes (`rte`), or a line drawn on the map.
- **Heights:** the ones in the file, or the Copernicus GLO-30 elevation model when the file has none or the user asks for it.
- **Route facts:** distance, ascent, descent, slope, individual climbs, route shape, an effort rating, and walking time from the Swiss hiking time formula.
- **Day plan:** arrival times from a start time, pace and breaks, checked against sunset, with the hourly forecast at the highest point.
- **Map and profile:** both coloured by steepness and linked by one cursor. Selecting a stretch of the profile measures it and shows it on the map.
- **Other tools:** compare up to three routes, reverse a route, add the way back to a one-way route, switch metric and imperial units.
- **Output:** a printable route card, a GPX with the climbs marked, and a CSV with one row per sample.

There are no accounts, no database and no API keys. The server keeps nothing between requests except in-memory caches of terrain data and example routes. Opened routes are stored in the visitor's browser.

## System architecture

```mermaid
flowchart LR
    subgraph browser["Browser (web/src)"]
        pages["Pages: Start, RoutePage, Draw, Compare, Method"]
        personal["Personal figures: lib/plan.ts, lib/daylight.ts"]
        store[("IndexedDB routes, localStorage settings, sessionStorage draft")]
        pages --> personal
        pages <--> store
    end

    subgraph server["Python process (hikeiq/)"]
        api["api.py: /api routes and built interface"]
        gpx["gpx.py: parse and validate"]
        analysis["analysis.py: route facts"]
        elevation["elevation.py: ground heights"]
        trails["trails.py: example routes"]
        api --> gpx
        api --> analysis
        api --> trails
        analysis --> elevation
    end

    subgraph outside["External services"]
        dem["Copernicus GLO-30 and GLO-90 on S3"]
        tiles["OpenTopoMap, CARTO, Esri, Terrain Tiles"]
        meteo["Open-Meteo forecast and geocoding"]
    end

    pages -- "GPX upload or JSON points" --> api
    api -- "analysis JSON" --> pages
    elevation -- "HTTP range requests" --> dem
    pages -- "map images and relief" --> tiles
    pages -- "forecast, place search" --> meteo
```

One Python process serves both the API and the compiled client. The browser calls the map and weather services directly; the server only ever calls the elevation buckets.

### Request flow: opening a GPX file

```mermaid
sequenceDiagram
    actor User
    participant Opener as Opener.tsx
    participant Client as lib/api.ts
    participant API as api.py
    participant Parser as gpx.py
    participant Engine as analysis.py
    participant DEM as elevation.py
    participant Store as lib/library.ts

    User->>Opener: Drop or pick a file
    Opener->>Opener: Check extension and 20 MB limit
    Opener->>Client: analyseFile(file)
    Client->>Client: Gzip if 1 MB or larger
    Client->>API: POST /api/analyse (multipart)
    API->>API: Unpack gzip, enforce 20 MB
    API->>Parser: parse_gpx(data, file name)
    Parser-->>API: Route (segments, waypoints)
    API->>Engine: analyse(route, elevation)
    Engine->>Engine: Resample to an even spacing
    alt Heights are recorded in the file
        Engine->>Engine: Use the file's heights
    else No usable heights, or model requested
        Engine->>DEM: sample(lat, lon)
        DEM-->>Engine: Height at each sample
    end
    Engine-->>API: Analysis (plain JSON data)
    API-->>Client: 200 with analysis, or 4xx with an error sentence
    Client->>Store: saveRoute(analysis, file)
    Store-->>User: Navigate to /route/:id
```

Drawn lines and transformed routes use the same pipeline through `POST /api/analyse/points`, which skips the parser and builds a `Route` with `route_from_points`.

### Component boundaries

| Component | Owns | Does not do |
| --- | --- | --- |
| `hikeiq/gpx.py` | GPX to arrays, input limits, user-facing parse errors | Terrain, statistics |
| `hikeiq/elevation.py` | Height for a coordinate, network access, tile caches | Know what a route is |
| `hikeiq/analysis.py` | Everything that is true for any person walking the route | Pace, weight, dates, weather |
| `hikeiq/api.py` | HTTP, limits, headers, error format, static files | Calculations |
| `hikeiq/trails.py` | Precomputed example routes | Analysis at request time |
| `web/src/lib/` | Everything that depends on the person or the day, storage, export, formatting | DOM, apart from the file download helper and settings context |
| `web/src/components/`, `pages/` | Rendering and interaction | Terrain analysis |

The split between `analysis.py` and `lib/plan.ts` is the main one: changing pace, breaks, start time or pack weight never needs a request.

## Core logic and algorithms

All route analysis runs in `analyse()` in [`hikeiq/analysis.py`](hikeiq/analysis.py):

```mermaid
flowchart TD
    route["Route: segments of lat, lon, ele, time"] --> resample["_resample(): even spacing, gaps kept apart"]
    resample --> source{"Heights: auto, file or model"}
    source -- "file" --> smooth["_smooth(): Gaussian, sigma 30 m"]
    source -- "model" --> sample["elevation.sample()"]
    sample --> smooth
    smooth --> turns["turning_points(): 5 m threshold"]
    turns --> cumulative["_cumulative_climb(): running ascent and descent"]
    smooth --> grades["_grades(): slope over 100 m"]
    grades --> time["minutes_per_km(): Swiss formula"]
    cumulative --> climbs["_climbs(): named climbs"]
    time --> climbs
    cumulative --> effort["effort_rating(): Shenandoah formula"]
    climbs --> result["Analysis JSON"]
    effort --> result
    time --> result
```

### Parsing (`gpx.py`)

`parse_gpx()` ignores XML namespaces, so GPX 1.0, 1.1 and files without a namespace all work.

- Tracks win over routes. `rte` elements are read only when no usable `trkseg` exists.
- All tracks in a file are joined into one route. Each `trkseg` stays a separate `Segment`.
- Points with missing or out-of-range coordinates are skipped. Segments with fewer than two valid points are dropped.
- Missing or unreadable heights and times become `NaN`; nothing is filled in here.
- The name comes from the track, then `<metadata><name>`, then the root, then the file name. The author's name in `<metadata><author>` is never used, because some devices put a brand name there.
- XML is parsed with `defusedxml`, which rejects entity declarations.

### Resampling

`_resample()` measures each segment with the haversine distance and interpolates it at an even step of `max(10 m, length / 2500)`. This makes every later step independent of how often the device logged.

- The distance between the end of one segment and the start of the next is added to `gap_m` and left out of distance and time. `breaks` lists the first sample after each gap.
- Longitudes are unwrapped before interpolation, so a route across the 180th meridian stays continuous.
- `_drop_unsettled()` blanks heights in the first and last 200 m when they change faster than the horizontal distance covered. Watches often start with a stale barometer reading that would otherwise appear as a cliff at the trailhead.
- A segment keeps its recorded heights if at least 80 % of its points have one; the rest are interpolated. If any segment fails this, or every height is identical, the file counts as having no heights.

### Choosing and reading heights

| `elevation` | Behaviour |
| --- | --- |
| `auto` | File heights when they are usable, otherwise the model |
| `file` | File heights, or a 422 if there are none |
| `model` | Always the model |

`sample()` in [`hikeiq/elevation.py`](hikeiq/elevation.py) reads Copernicus tiles in place. Each covers 1 × 1 degree and is about 40 MB, but they are cloud-optimised GeoTIFFs, so GDAL's `/vsicurl/` can fetch a window with HTTP range requests.

```mermaid
flowchart TD
    start["sample(lat, lon)"] --> squares["Group points by 1 degree square (floor)"]
    squares --> limit{"More than 40 squares?"}
    limit -- "yes" --> unavailable["ElevationUnavailable"]
    limit -- "no" --> try30{"HEAD: GLO-30 file exists?"}
    try30 -- "200" --> read["Read 512 px blocks, interpolate bilinearly"]
    try30 -- "404" --> try90{"HEAD: GLO-90 file exists?"}
    try90 -- "200" --> read
    try90 -- "404" --> sea["Open sea: 0 m"]
    try30 -- "other error" --> unavailable
    try90 -- "other error" --> unavailable
    read -- "read error" --> unavailable
```

- Square names use `floor`, not truncation. Longitude -104.99 belongs to `W105`, and `int()` would select the neighbouring square.
- The 90 m fallback matters because some countries are missing from the public 30 m set. Without it their mountains would read as sea level.
- Only a 404 from both datasets means sea. A timeout, a 5xx or a failed read raises `ElevationUnavailable`, which the user sees as an error. An outage never becomes a height of 0 m.
- Blocks are read with one extra row and column, so interpolation works across block edges. At the edge of a square the edge value is used.
- GDAL retries failed reads twice with a 0.5 s delay. The connect timeout is 8 s and the request timeout 15 s.

### Ascent, descent and slope

Adding up every positive height difference counts sensor jitter as climbing. `tests/test_analysis.py` shows a flat 8 km track with 2 m of noise summing to more than 800 m that way. Two steps prevent it:

1. `_smooth()` applies a Gaussian with a sigma of 30 m along the path. The signal is extended by point reflection at both ends, which keeps the end points and any constant slope unchanged.
2. `turning_points()` walks the smoothed profile and accepts a reversal only after the height has moved 5 m the other way. `_cumulative_climb()` then builds running totals between accepted turns.

Slope at a sample is the height difference across a 100 m window centred on it, so a single bad reading cannot produce an extreme gradient. Segments are processed separately; a gap never creates a climb.

### Walking time

`minutes_per_km()` evaluates the 15th-degree polynomial used for Swiss hiking routes, with coefficients as published in [swisstopo's map viewer](https://github.com/geoadmin/web-mapviewer).

| Slope | -40 % | -25 % | -10 % | 0 % | 10 % | 25 % | 40 % | 50 % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Minutes per km | 36.0 | 23.6 | 14.2 | 14.3 | 20.0 | 40.2 | 68.0 | 85.0 |

The polynomial is applied up to 40 % in either direction. Its official range ends at 25 %, so values between the two are an extension. Beyond 40 % the time grows linearly (17 minutes per 10 % uphill, 9 downhill). The total is the sum over all samples, not one value for the average slope.

### Climbs

`_climbs()` finds the rises worth naming:

1. Run `turning_points()` again with a coarser threshold of 8 % of the route's height range, clamped to 15–40 m, so short dips do not split a climb.
2. Keep rises of at least 40 m.
3. `_split_climb()` recursively cuts rises of at least 3 km and 100 m where a part is 1.3 times steeper than the whole and holds at least 30 % of the gain. This keeps a steep final hour from being averaged into a gentle approach.
4. Trim the flat run-in and run-out: 1.5 % of the gain at each end.
5. Drop anything shorter than 50 m or below 3 % on average.

`gain_m` is the cumulative ascent inside the climb and `grade` is net height over length, so on a climb with dips `gain_m / length_m` is more than `grade`.

### Effort and steepness

`effort_rating()` is [Shenandoah National Park's formula](https://www.nps.gov/shen/planyourvisit/how-to-determine-hiking-difficulty.htm): `sqrt(2 × ascent_ft × distance_mi)`. The levels change at 50, 100, 150 and 200 points. Steepness adds up the metres walked in five bands (edges at 5, 10, 20 and 30 %), uphill and downhill separately.

### Shape, drift and recordings

- `_shape()`: ends further apart than `max(150 m, 3 % of the length)` means `one-way`. Otherwise 25 points from the first half are compared with the second half. A median distance under 40 m means `there-and-back`; anything else is a `loop`.
- `drift_m` is the difference in recorded height between start and finish of a closed route. The two points are at most 150 m or 3 % of the length apart, so a large value is mostly instrument error. The client shows a notice from 15 m.
- `_recording()` reports total and moving time only for believable timestamps: complete, never decreasing, at least five minutes long, and with at least 90 % of intervals on whole seconds. Planned courses carry computed fractional times and are rejected by the last rule. Moving time counts 10 s steps where the speed over the next 30 s exceeds 0.3 m/s.

### Personal figures (client)

| Figure | Code | Rule |
| --- | --- | --- |
| Pace | `lib/plan.ts`, `paceFactor` | Relaxed 1.25, signpost 1, brisk 0.8, or the recorded moving time divided by the formula's time when that ratio is 0.5–2 |
| Arrival time | `makePlan` | `min[i] × pace × (1 + breaks / 60)`, with breaks spread evenly |
| Energy | `energy` | Pandolf, Givoni and Goldman (1977), terrain factor 1.2; descents count as level ground |
| Water | `water` | 0.5 l per walking hour, rounded up to half litres |
| Sunrise, sunset | `lib/daylight.ts`, `sunTimes` | NOAA solar equations for the start point and a flat horizon; handles polar day and night |
| Time zone | `components/DayPlan.tsx`, `useDay` | Looked up from the start coordinate; the table is loaded lazily |
| Daylight verdict | `DayPlan.tsx`, `Verdict` | Warns when the walk ends after sunset or less than 60 minutes before it, or starts more than 30 minutes before sunrise. Latest start is sunset minus 60 minutes minus the total time |
| Forecast | `lib/weather.ts` | Open-Meteo, hourly, at the highest point and its height, for the next 16 days |

### Reversing and extending a route

`reversed()` and `thereAndBack()` in [`web/src/lib/api.ts`](web/src/lib/api.ts) send an analysed route back through `/api/analyse/points` with `settled: true`. That flag tells the engine the heights have already been cleaned and smoothed. Without it a second smoothing pass would lower the ascent slightly each time. The original `distances` are sent along as well, because the resampled points cut corners that the first measurement included.

### Route page states

`RoutePage.tsx` serves both example routes (`/trail/:slug`, from the API) and saved routes (`/route/:id`, from IndexedDB). Its state is one union value:

| State | Entered when | Leaves by |
| --- | --- | --- |
| `loading` | The page opens, or the user presses "Try again" | Any of the states below |
| Loaded (`{ route, saved? }`) | The route is found | Reversing or adding the way back opens a new `/route/:id`. Renaming or switching the height source stays here |
| `missing` | A saved id is not in this browser | Link to the start page |
| `{ failed }` | The service does not answer, or the example slug is unknown | "Try again" returns to `loading` |

Renaming and switching the height source save under the same id. Switching re-uploads the original `File` kept beside the analysis.

### Map and profile

- `lib/cursor.ts` holds the shared cursor outside React state and exposes it with `useSyncExternalStore`. Moving the pointer redraws two small layers and leaves the page alone.
- `RouteMap.tsx` keeps the map instance in state only after its `load` event. Effects depend on that instance, so none of them can touch a map that is still loading.
- `Profile.tsx` is hand-written SVG. The drawing is memoised on route, zoom and size; the crosshair is a separate layer. It works as a keyboard slider: arrow keys move, Shift with arrow keys selects, Escape clears.
- If WebGL is missing, a message replaces the map. If four tile requests fail and none succeeds, a notice appears. The profile and all figures work in both cases.

### Caching

| What | Where | Size and lifetime |
| --- | --- | --- |
| Square metadata, including "open sea" | `elevation._square`, `lru_cache` | 512 entries per process |
| Height blocks, 513 × 513 `float32` | `elevation._block`, `lru_cache` | 96 entries, about 100 MB at most |
| Example routes and their listing | `trails.trail`, `trails.listing` | Until the process ends |
| Hashed client assets | `Cache-Control` in `api.interface` | One year, `immutable` |
| `index.html`, other static files | `Cache-Control: no-cache` | Revalidated on every load |
| Opened routes | `Map` in `lib/library.ts`, backed by IndexedDB | Until the visitor removes them |

`lru_cache` does not store exceptions, so an elevation outage is retried on the next request.

### Limits and failure handling

| Check | Limit | Response |
| --- | --- | --- |
| Upload size, measured after unpacking gzip | 20 MB | 413 |
| Points in a file | 200,000 | 422 |
| Points in `/api/analyse/points` | 2 to 10,000 | 422 |
| Route length | 100 m to 500 km | 422 |
| Waypoints | First 200 are read; those within 250 m of the route are kept | Ignored otherwise |
| Elevation squares per lookup | 40 | 422, or an error message from the command line |
| Elevation service down | | 422, saying whether the file's own heights still work |

`RouteError` and `HTTPException` messages are written for the person using the app. `api.py` returns them as `{"error": "..."}` and `ServiceError` in `lib/api.ts` shows them unchanged. Unexpected exceptions are logged under the `hikeiq` logger and return a generic 500. On the client, an error boundary keyed by path (`Safety` in `App.tsx`) contains rendering failures to one page.

## Repository structure

```text
.
├── hikeiq/                     Python package: analysis engine and web service
│   ├── __main__.py             Command line: serve, analyse, elevation, build-trails
│   ├── api.py                  FastAPI app, limits, security headers, static files
│   ├── gpx.py                  GPX parsing; Route, Segment, Waypoint, RouteError
│   ├── elevation.py            Copernicus GLO-30 and GLO-90 reader with caches
│   ├── analysis.py             Resampling, ascent, slope, time, climbs, effort
│   ├── trails.py               Example route registry and builder
│   └── trail_data/*.json       Precomputed analyses of the example routes
├── web/                        React client
│   ├── index.html              Vite entry and page metadata
│   ├── public/                 Favicon and share image
│   ├── vite.config.ts          Build, dev proxy to port 8000, Vitest
│   └── src/
│       ├── App.tsx             Routes, lazy loading, error boundary
│       ├── lib/                API client, plan, daylight, weather, storage, export
│       ├── components/         Map, profile, sign, day plan, route facts, print card
│       ├── pages/              Start, RoutePage, Draw, Compare, Method, NotFound
│       └── styles/             Tokens and base, parts, pages, print
├── tests/                      Pytest suite; conftest.py builds synthetic GPX
├── data/raw/                   Source GPX of the example routes, sample CSV
├── .github/workflows/ci.yml    Lint, tests and build
├── .devcontainer/              Python 3.13 and Node 22 container
├── Dockerfile                  Two-stage image: client build, then Python
├── render.yaml                 Render blueprint using the Dockerfile
├── vercel.json                 Vercel build and function settings
├── pyproject.toml              Package metadata, pytest and Ruff settings
└── requirements*.txt           Runtime and development dependencies
```

`web/dist/` is the build output that `api.py` serves. It is not in git.

## Tech stack

| Technology | Used for | Why |
| --- | --- | --- |
| Python 3.10+, FastAPI, Uvicorn | Web service | Typed request validation; sync handlers run in a thread pool, which suits blocking raster reads |
| NumPy | All profile maths | Analysis is array work over at most a few thousand samples |
| Rasterio (GDAL) | Elevation tiles | Windowed reads of remote GeoTIFFs over HTTP |
| defusedxml | GPX parsing | Uploaded XML is untrusted |
| certifi | TLS for tile lookups | Some macOS Python builds ship without root certificates |
| python-multipart | File uploads | Required by FastAPI for form data |
| React 19, TypeScript 7, Vite 8 | Client | Component model, strict types, code splitting per page |
| MapLibre GL 6 | Map and 3D terrain | Renders raster maps and terrain without an access token |
| wouter | Client routing | Six routes need little more than path matching |
| idb-keyval | Saved routes | IndexedDB can store the original `File` next to the analysis |
| @photostructure/tz-lookup | Time zone from coordinates | Works offline once loaded |
| lucide-react, Fontsource Sofia Sans | Icons, self-hosted fonts | No font or icon CDN |
| Pytest, Vitest, Ruff, Prettier | Tests, linting, formatting | The first three run in CI |

| External service | Called from | Purpose |
| --- | --- | --- |
| [Copernicus GLO-30 and GLO-90](https://registry.opendata.aws/copernicus-dem/) (AWS S3) | Server | Ground heights |
| [OpenTopoMap](https://opentopomap.org), [CARTO](https://carto.com) Voyager, Esri World Imagery | Browser | Base maps |
| [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (AWS S3) | Browser | Relief for the 3D view |
| [Open-Meteo](https://open-meteo.com) | Browser | Forecast and place search |

None of them needs a key.

## Data model, API and CLI

### Server types

`Route` holds a name, a `kind` (`track`, `route` or `drawn`), a list of `Segment` (NumPy arrays `lat`, `lon`, `ele`, `time` and an optional `dist`) and a list of `Waypoint`. All are frozen dataclasses in `hikeiq/gpx.py`.

### The analysis document

`analyse()` returns plain JSON data. The TypeScript mirror is [`web/src/lib/types.ts`](web/src/lib/types.ts).

| Field | Content |
| --- | --- |
| `name`, `kind` | Route name and origin |
| `slug`, `place` | Example routes only |
| `elevation` | `source` (`file` or `model`), `recorded`, `drift_m` |
| `summary` | `distance_m`, `ascent_m`, `descent_m`, `highest_m`, `lowest_m`, `highest_at`, `lowest_at`, `minutes`, `shape`, `steepest_up`, `steepest_down`, `gap_m` |
| `effort` | `rating`, `label` |
| `climbs[]` | `from`, `to`, `gain_m`, `length_m`, `grade`, `steepest`, `minutes` |
| `steepness[]` | `from`, `to` (`null` for the last band), `up_m`, `down_m` |
| `recording` | `started`, `total_minutes`, `moving_minutes`, or `null` |
| `waypoints[]` | `name`, `lat`, `lon`, `at` |
| `breaks[]` | First sample after each gap |
| `points` | Parallel arrays `d`, `lat`, `lon`, `ele`, `grade`, `up`, `down`, `min` |

`from`, `to`, `at`, `highest_at`, `lowest_at` and `breaks` are indices into the `points` arrays. `up`, `down` and `min` are running totals, so the figures for any stretch are the difference between two entries.

### HTTP API

No endpoint needs authentication. Interactive documentation is at `/api/docs`, the schema at `/api/openapi.json`.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/health` | | `{"ok": true, "version": "2.0.0"}` |
| `GET /api/trails` | | List of `slug`, `name`, `place`, `summary`, `effort`, `outline` (48 heights) |
| `GET /api/trails/{slug}` | | Analysis document, 404 for an unknown slug |
| `POST /api/analyse` | Multipart: `file` (GPX, optionally gzipped), `elevation` (`auto`, `file`, `model`; default `auto`) | Analysis document |
| `POST /api/analyse/points` | JSON, see below | Analysis document |
| `GET /{path}` | | A file from `web/dist`, or `index.html` for client routes |

```bash
curl -F "file=@data/raw/Lago di sorapis.gpx" -F elevation=file http://127.0.0.1:8000/api/analyse

curl -H "Content-Type: application/json" \
  -d '{"name": "Ridge", "points": [[46.00, 8.00], [46.03, 8.00]], "elevations": [1000, 1300]}' \
  http://127.0.0.1:8000/api/analyse/points
```

| `/api/analyse/points` field | Type | Notes |
| --- | --- | --- |
| `points` | `[lat, lon][]` | Required. Latitude first |
| `name` | string | Up to 200 characters, cut to 120 |
| `elevations` | `number[]` | One per point. Left out: the elevation model is used |
| `distances` | `number[]` | Metres from the start, one per point, never decreasing |
| `breaks` | `number[]` | Index of the first point after each gap |
| `settled` | boolean | Heights were already cleaned by an earlier analysis |

Errors are `{"error": "sentence"}` with status 404, 413, 422 or 500.

### Browser storage

| Store | Key | Content |
| --- | --- | --- |
| IndexedDB `hikeiq`, store `routes` | Eight-character id | `{ id, added, route, file? }` |
| `localStorage` | `hikeiq.settings` | Units, pace, breaks, start time, body and pack weight, base map |
| `sessionStorage` | `hikeiq.draft` | Points of an unfinished drawing |

Every access is guarded. When storage is refused, routes and settings last until the page is reloaded.

### Command line

| Command | Options | Purpose |
| --- | --- | --- |
| `python -m hikeiq serve` | `--host` (127.0.0.1), `--port` (8000), `--reload` | Run the web app |
| `python -m hikeiq analyse FILE.gpx` | `--elevation auto\|file\|model`, `--json` | Print the facts about one file |
| `python -m hikeiq elevation IN.csv -o OUT.csv` | `-o` is required | Add `elevation_m` to rows with `latitude` and `longitude` |
| `python -m hikeiq build-trails` | | Recompute `hikeiq/trail_data/` |

```console
$ python -m hikeiq analyse "data/raw/Lago di sorapis.gpx"
Lago di Sorapis (215)
  Distance   7.7 km (one-way)
  Ascent     391 m
  Descent    245 m
  Heights    1725 to 1942 m
  Walking    2 h 20 min without breaks
  Effort     Demanding (111 on the Shenandoah scale)
  Climb      km 1.3: 91 m over 1.1 km, 5.3 %
  Climb      km 3.8: 175 m over 1.2 km, 13.1 %
  Climb      km 5.1: 105 m over 1.5 km, 5.1 %
```

`pip install -e .` also installs the same commands as `hikeiq`.

## Engineering decisions and trade-offs

**Route facts on the server, personal figures in the client.** The response carries cumulative arrays, so the client can answer "when do I reach this point" or "how much ascent is in this stretch" by subtraction. The cost is a larger response: 1,281 samples for the 1.5 MB Nanos recording, 72 KB of JSON, 23 KB gzipped.

**Remote windows, not tile downloads.** Reading 512 px blocks over HTTP avoids 40 MB downloads and a tile store on disk. The first request in a new area pays for several round trips; later ones hit the block cache.

**Fail loudly on missing heights.** Returning 0 m on a network error would produce a plausible, wrong analysis. Every path that cannot tell sea from failure raises.

**Published formulas only.** Walking time, effort and energy come from cited sources, so results can be checked. The Method page (`pages/Method.tsx`) states each formula's limits to the user.

**Precomputed example routes.** They open without the elevation service and make the start page independent of any third party. The JSON in `trail_data/` must be rebuilt when the analysis changes, and a test compares one route to catch stale files.

**No database.** Routes live in the visitor's browser. Uploaded files are analysed and discarded, there is no personal data to protect on the server, and instances need no shared state. The cost is that routes do not follow a user to another device.

**Hand-written profile chart.** It needs per-slope colouring, selection, zoom, a map-linked cursor, keyboard control and a print version. That is about 440 lines of SVG code, compared with bending a chart library to the same behaviour.

**Client-side gzip.** Some hosts refuse request bodies over 4.5 MB. GPX compresses to roughly a tenth, so files from 1 MB are compressed with `CompressionStream`. The server unpacks with a hard output cap, so a small archive cannot expand without limit.

### Security

- Uploaded XML goes through `defusedxml`; file size, point count, route length and coordinate ranges are checked.
- `add_headers` in `api.py` sets a Content Security Policy that lists every allowed external host, plus `nosniff`, a referrer policy and a permissions policy. `/api/docs` is exempt because Swagger UI loads its assets from a CDN.
- Static paths are resolved and must stay inside `web/dist`.
- The Docker image runs as an unprivileged user.
- There are no cookies, sessions or secrets.

### Interface conventions

The look follows Swiss trail signposts. The tokens are at the top of [`web/src/styles/base.css`](web/src/styles/base.css).

- Yellow (`--sign`) marks the sign, the main button and the walk itself. Blue (`--blue`) marks selection, focus and links.
- The arrow shape carries walking times only. It is not a button or a badge.
- The five steepness colours form one light-to-dark ramp and always appear with a legend. The topographic map is desaturated because it draws main roads in a similar orange.
- Good, care and bad messages pair their colour with an icon and a sentence.
- Walking times on signs are rounded to five minutes, because the estimate is no finer than that.
- Animations respect `prefers-reduced-motion`.

## Setup, configuration and usage

### Prerequisites

- Python 3.10 or newer
- Node.js 22.12 or newer, to build the client

### Install and run

```bash
git clone https://github.com/yugbathla30/HikeIQ.git
cd HikeIQ
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
npm --prefix web ci && npm --prefix web run build
python -m hikeiq serve
```

Open <http://127.0.0.1:8000>.

### Development

Run the two servers side by side:

```bash
python -m hikeiq serve --reload     # API on port 8000
npm --prefix web run dev            # client with live reload, proxies /api to port 8000
```

The dev container in `.devcontainer/` installs both toolchains, builds the client and starts the server.

### Environment variables

All are optional. The app runs with none of them set.

| Name | Default | Purpose |
| --- | --- | --- |
| `HIKEIQ_DEM_30M` | `https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com` | Base URL of the GLO-30 files. A mirror must keep the Copernicus folder and file names |
| `HIKEIQ_DEM_90M` | `https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com` | Base URL of the GLO-90 fallback |
| `PORT` | `8000` | Port in the Docker image only. Elsewhere use `--port` |

There is no `.env.example` because there are no secrets to configure, and the app does not load `.env` files.

## Deployment

The service is one process that serves the API and `web/dist`. The live app at [hike-iq.vercel.app](https://hike-iq.vercel.app) runs on Vercel, which deploys every push to `main`.

**Docker**

```bash
docker build -t hikeiq .
docker run -p 8000:8000 hikeiq
```

The first stage builds the client with Node 22. The second installs `libexpat` and the Python dependencies on `python:3.13-slim` and copies the package and the built client.

**Render.** `render.yaml` defines a Docker web service on the free plan with `/api/health` as its health check. Create a Blueprint from the repository.

**Vercel**

```bash
npx vercel@latest --prod
```

`vercel.json` builds the client and packages `hikeiq.api:app` as one Python function in `fra1`, the same region as the elevation buckets, with a 60-second limit. The entry point is set under `[tool.vercel]` in `pyproject.toml`. Rasterio's Linux wheels need `libexpat` from the system and Vercel's runtime image does not have it, so the build command copies it into the package and `hikeiq/__init__.py` loads it before rasterio. The in-memory caches are per instance and start empty after a cold start.

## Debugging and extending

| Symptom | Where to look |
| --- | --- |
| "The interface has not been built" (503) | `web/dist` is missing. Run `npm --prefix web ci && npm --prefix web run build` |
| "The elevation service could not be reached" | Run `python -m hikeiq elevation data/raw/input.csv -o heights.csv`. If it fails too, check outbound HTTPS to the two S3 hosts |
| `libexpat.so.1: cannot open shared object file` at start | The host has no `libexpat`, which rasterio needs. Install it (`libexpat1` on Debian, `expat` on Amazon Linux) |
| Ascent differs from another app | Compare `--elevation file` with `--elevation model`, then look at `SMOOTH_M` and `NOISE_M` in `analysis.py` |
| Wrong or missing climbs | Inspect `python -m hikeiq analyse FILE --json`, then `_climbs` and `_split_climb` |
| A new map or API works in `npm run dev` but not from Python | The Content Security Policy in `api.py`. The Vite dev server does not send it |
| `test_bundled_results_are_up_to_date` fails | The analysis changed. Run `python -m hikeiq build-trails` |

Common changes:

- **Add an example route:** put the GPX in `data/raw/`, add a tuple to `TRAILS` in `hikeiq/trails.py`, run `build-trails`.
- **Add a field to the analysis:** extend the dictionary returned by `analyse()`, mirror it in `web/src/lib/types.ts`, run `build-trails`. Routes already saved in browsers will not have it.
- **Change the steepness bands:** edit `GRADE_EDGES` in both `hikeiq/analysis.py` and `web/src/lib/grade.ts`, plus the colour ramp in the latter.
- **Add a base map:** add it to `RASTERS` in `RouteMap.tsx` and to the `basemap` type in `lib/settings.tsx`, add the option in `RouteMap.tsx` and `Draw.tsx`, and add its host to `TILES` in `api.py`.

## Testing and verification

```bash
pip install -r requirements-dev.txt
pytest                             # offline
pytest -m network                  # known heights against the live elevation buckets
ruff check hikeiq tests
ruff format --check hikeiq tests

npm --prefix web test              # Vitest
npm --prefix web run check         # TypeScript only
npm --prefix web run build         # type check and production build
(cd web && npx prettier --check src)
```

| File | Covers |
| --- | --- |
| `tests/test_gpx.py` | Names, repeated coordinates, planned routes, missing namespaces, bad coordinates, malformed and hostile files |
| `tests/test_analysis.py` | Synthetic hills with known answers: noise rejection, climbs, gaps, barometer start-up, time formula, effort reference value, 180th meridian |
| `tests/test_elevation.py` | A local HTTP server with range support stands in for S3: interpolation, partial downloads, 90 m fallback, sea, outages |
| `tests/test_api.py` | Endpoints, limits, gzip uploads, error format, headers, path traversal, command line |
| `web/src/lib/lib.test.ts` | Daylight, plan, energy, formatting, axis ticks, GPX and CSV export |

Tests marked `network` are deselected by default in `pyproject.toml`. CI (`.github/workflows/ci.yml`) runs `ruff check` and Pytest on Python 3.10 and 3.13, and the client tests and build on Node 22. The network tests run there too but cannot fail the build.

## Known limitations and future work

**Analysis**

- The engine sees a line and its heights. It knows nothing about surface, exposure, snow, river crossings or closures, and the effort rating is not an alpine grade.
- Walking times above 25 % slope extend the published formula and are less certain.
- Copernicus is a surface model with 30 m cells. It includes treetops and roofs and flattens narrow ridges and gorges.
- Heights are all from one source. A file with one segment lacking heights uses the model for the whole route.
- Sunset assumes a flat horizon at the start point. In a valley the sun goes earlier.
- Drawn routes join points with straight lines; there is no snapping to paths.

**Service**

- There is no rate limiting or authentication. A public instance needs both in front of it if abuse is a concern.
- The 20 MB limit is checked after the request body has been received, and Starlette buffers files over 1 MB in a temporary file for the length of the request. Enforce a body limit at the proxy as well.
- Unsupported methods return Starlette's `{"detail": ...}` and not the `{"error": ...}` format.
- The interface is served from `web/dist` next to the package, so an installed wheel contains the engine and API but not the client.

**Client**

- Saved analyses carry no schema version, so a change to the analysis document has no migration for routes already in a browser.
- Automated client tests cover `lib/` only. There are no component or browser tests in the repository, and no ESLint setup.
- Open-Meteo's free service is for non-commercial use, and the public map tile servers have their own usage policies.

**Repository**

- `test_bundled_results_are_up_to_date` checks one of the five example routes.
- There is no licence file yet.

## Attribution

Map data © OpenStreetMap contributors. Topographic map style © OpenTopoMap (CC-BY-SA). Base map © CARTO. Imagery by Esri, Maxar and Earthstar Geographics. Forecasts by Open-Meteo. Elevation from the Copernicus DEM and AWS Terrain Tiles.
