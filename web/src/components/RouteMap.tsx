import 'maplibre-gl/dist/maplibre-gl.css';
import type * as GeoJSON from 'geojson';
import * as maplibre from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Box } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Cursor } from '../lib/cursor';
import { bandOf, GRADE_COLOURS } from '../lib/grade';
import { useSettings, type Settings } from '../lib/settings';
import type { Analysis } from '../lib/types';
import { Segments } from './Segments';

maplibre.setWorkerUrl(workerUrl);

export type Range = [number, number];

/** Leaves room for the map buttons at the top and the credits at the foot. */
const PHONE_PADDING = { top: 84, bottom: 56, left: 36, right: 56 };

const RASTERS: Record<Settings['basemap'], { tiles: string[]; maxzoom: number; attribution: string }> = {
  topo: {
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    maxzoom: 17,
    attribution:
      'Map: © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA), © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  plain: {
    tiles: ['https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution:
      'Map: © <a href="https://carto.com/attributions">CARTO</a>, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  satellite: {
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    maxzoom: 18,
    attribution: 'Imagery: Esri, Maxar, Earthstar Geographics',
  },
};

export function mapStyle(basemap: Settings['basemap']): maplibre.StyleSpecification {
  const names = Object.keys(RASTERS) as Settings['basemap'][];
  return {
    version: 8,
    sources: {
      ...Object.fromEntries(names.map((n) => [n, { type: 'raster' as const, tileSize: 256, ...RASTERS[n] }])),
      heights: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 14,
        attribution: 'Relief: <a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles</a>',
      },
    },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': '#dfe5e3' } },
      ...names.map((n) => ({
        id: n,
        type: 'raster' as const,
        source: n,
        layout: { visibility: n === basemap ? ('visible' as const) : ('none' as const) },
        // OpenTopoMap draws main roads in the same orange as a 10 % slope, so its colours are muted.
        paint: n === 'topo' ? { 'raster-saturation': -0.72, 'raster-brightness-min': 0.1 } : {},
      })),
    ],
  };
}

export function setBasemap(map: maplibre.Map, basemap: Settings['basemap']) {
  for (const name of Object.keys(RASTERS)) {
    map.setLayoutProperty(name, 'visibility', name === basemap ? 'visible' : 'none');
  }
}

/** One line per stretch of equal steepness. Gaps between recordings stay open. */
function routeLines(route: Analysis): GeoJSON.FeatureCollection {
  const { lat, lon, grade } = route.points;
  const gaps = new Set(route.breaks);
  const features: GeoJSON.Feature[] = [];
  let from = 0;
  for (let i = 1; i < lat.length; i++) {
    const ends = i === lat.length - 1 || gaps.has(i + 1) || bandOf(grade[i + 1]) !== bandOf(grade[i]);
    if (gaps.has(i)) {
      from = i;
      continue;
    }
    if (!ends) continue;
    features.push({
      type: 'Feature',
      properties: { band: bandOf(grade[i]) },
      geometry: { type: 'LineString', coordinates: line(lon, lat, from, i) },
    });
    from = i;
  }
  return { type: 'FeatureCollection', features };
}

const line = (lon: number[], lat: number[], from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, k) => [lon[from + k], lat[from + k]]);

function bounds(route: Analysis, [from, to]: Range) {
  const box = new maplibre.LngLatBounds();
  for (const point of line(route.points.lon, route.points.lat, from, to)) box.extend(point as [number, number]);
  return box;
}

function pin(kind: string, label: string) {
  const element = document.createElement('div');
  element.className = `pin pin--${kind}`;
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', label);
  element.title = label;
  return element;
}

/** Arrowheads that show which way the route runs. */
function arrowImage() {
  const size = 22;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const paint = canvas.getContext('2d')!;
  paint.lineWidth = 3;
  paint.strokeStyle = '#fff';
  paint.lineCap = paint.lineJoin = 'round';
  paint.beginPath();
  paint.moveTo(8, 6);
  paint.lineTo(14, 11);
  paint.lineTo(8, 16);
  paint.stroke();
  return paint.getImageData(0, 0, size, size);
}

interface Props {
  route: Analysis;
  cursor: Cursor;
  range: Range | null;
}

export function RouteMap({ route, cursor, range }: Props) {
  const box = useRef<HTMLDivElement>(null);
  /** The map once its style and layers are in place. Holding the map itself, and not a yes or no,
      keeps effects from touching a new map that is still loading. */
  const [live, setLive] = useState<maplibre.Map | null>(null);
  const [trouble, setTrouble] = useState<'none' | 'tiles' | 'webgl'>('none');
  const [tilted, setTilted] = useState(false);
  const [settings, update] = useSettings();

  useEffect(() => {
    if (!box.current) return;
    const small = matchMedia('(max-width: 899px)').matches;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let view: maplibre.Map;
    try {
      view = new maplibre.Map({
        container: box.current,
        style: mapStyle(settings.basemap),
        bounds: bounds(route, [0, route.points.d.length - 1]),
        fitBoundsOptions: { padding: small ? PHONE_PADDING : 64 },
        attributionControl: { compact: small },
        // On a phone one finger scrolls the page, two move the map.
        cooperativeGestures: matchMedia('(pointer: coarse)').matches && small,
        maxPitch: 75,
        fadeDuration: still ? 0 : 200,
      });
    } catch {
      setTrouble('webgl');
      return;
    }
    view.addControl(new maplibre.NavigationControl({ visualizePitch: true }), 'bottom-right');
    view.addControl(new maplibre.ScaleControl({ maxWidth: 110 }), 'bottom-left');

    // Counted for the map images only: the route itself arrives as tiles too, and always works.
    const isImage = (event: object) => 'sourceId' in event && String(event.sourceId) in RASTERS && 'tile' in event;
    let loaded = 0;
    let failed = 0;
    view.on('data', (event) => {
      if (isImage(event) && 'tile' in event && (event.tile as { state?: string } | undefined)?.state === 'loaded') {
        loaded += 1;
        setTrouble('none');
      }
    });
    view.on('error', (event) => {
      if (isImage(event)) failed += 1;
      if (failed >= 4 && !loaded) setTrouble('tiles');
    });

    view.on('load', () => {
      // The credits open over a small map on their own. Start them folded; their button opens them.
      if (small) box.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
      view.addImage('arrow', arrowImage(), { pixelRatio: 2 });
      view.addSource('route', { type: 'geojson', data: routeLines(route) });
      view.addSource('range', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      const round = { 'line-join': 'round', 'line-cap': 'round' } as const;
      view.addLayer({
        id: 'range',
        type: 'line',
        source: 'range',
        layout: round,
        paint: { 'line-color': '#0b57a4', 'line-width': 22, 'line-opacity': 0.7 },
      });
      view.addLayer({
        id: 'route-halo',
        type: 'line',
        source: 'route',
        layout: round,
        paint: { 'line-color': '#fff', 'line-width': 12 },
      });
      view.addLayer({
        id: 'route-edge',
        type: 'line',
        source: 'route',
        layout: round,
        paint: { 'line-color': '#14191b', 'line-width': 8 },
      });
      view.addLayer({
        id: 'route',
        type: 'line',
        source: 'route',
        layout: round,
        paint: {
          'line-width': 5,
          'line-color': [
            'match',
            ['get', 'band'],
            ...GRADE_COLOURS.flatMap((c, i) => [i, c]),
            GRADE_COLOURS[0],
          ] as never,
        },
      });
      view.addLayer({
        id: 'route-arrows',
        type: 'symbol',
        source: 'route',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 90,
          'icon-image': 'arrow',
          'icon-allow-overlap': true,
        },
        minzoom: 12.5,
      });

      const { lat, lon } = route.points;
      const last = lat.length - 1;
      const at = (i: number): [number, number] => [lon[i], lat[i]];
      const put = (element: HTMLElement, i: number) => new maplibre.Marker({ element }).setLngLat(at(i)).addTo(view);
      for (const point of route.waypoints) put(pin('waypoint', point.name), point.at);
      // A summit right beside the start or finish would sit under that marker.
      const top = new maplibre.LngLat(...at(route.summary.highest_at));
      if ([0, last].every((end) => top.distanceTo(new maplibre.LngLat(...at(end))) > 250)) {
        put(pin('top', 'Highest point'), route.summary.highest_at);
      }
      if (route.summary.shape === 'one-way') put(pin('finish', 'Finish'), last);
      put(pin('start', route.summary.shape === 'one-way' ? 'Start' : 'Start and finish'), 0);
      setLive(view);
    });

    const follow = (event: maplibre.MapMouseEvent) => {
      const { lat, lon } = route.points;
      const squeeze = Math.cos((event.lngLat.lat * Math.PI) / 180);
      let best = 0;
      let away = Infinity;
      for (let i = 0; i < lat.length; i++) {
        const gap = (lat[i] - event.lngLat.lat) ** 2 + ((lon[i] - event.lngLat.lng) * squeeze) ** 2;
        if (gap < away) [best, away] = [i, gap];
      }
      cursor.set(view.project([lon[best], lat[best]]).dist(event.point) < 28 ? best : null);
    };
    view.on('mousemove', follow);
    view.on('click', follow);
    view.on('mouseout', () => cursor.set(null));

    const dot = new maplibre.Marker({ element: pin('cursor', 'Point under the pointer') });
    const release = cursor.subscribe(() => {
      const i = cursor.get();
      if (i === null) dot.remove();
      else dot.setLngLat([route.points.lon[i], route.points.lat[i]]).addTo(view);
    });

    return () => {
      release();
      view.remove();
      setLive(null);
    };
    // Only new points need a new map. The base map changes through its own effect, and a new name
    // changes nothing here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.points, cursor]);

  useEffect(() => {
    if (live?.getLayer('route')) setBasemap(live, settings.basemap);
  }, [live, settings.basemap]);

  useEffect(() => {
    const source = live?.getSource('range') as maplibre.GeoJSONSource | undefined;
    if (!live || !source) return;
    source.setData({
      type: 'FeatureCollection',
      features: range
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: line(route.points.lon, route.points.lat, ...range) },
            },
          ]
        : [],
    });
    live.fitBounds(bounds(route, range ?? [0, route.points.d.length - 1]), {
      padding: matchMedia('(max-width: 899px)').matches ? PHONE_PADDING : 72,
      maxZoom: 15.5,
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, range, route.points]);

  useEffect(() => {
    if (!live?.getSource('heights')) return;
    live.setTerrain(tilted ? { source: 'heights', exaggeration: 1.2 } : null);
    live.easeTo({
      pitch: tilted ? 62 : 0,
      bearing: tilted ? live.getBearing() : 0,
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700,
    });
  }, [live, tilted]);

  if (trouble === 'webgl') {
    return (
      <div className="map map--off">
        <p>This browser cannot draw the map, because WebGL is turned off. The profile and all figures still work.</p>
      </div>
    );
  }
  return (
    <section className="map" aria-label="Map of the route">
      <div ref={box} className="map__canvas" />
      <div className="map__tools">
        <Segments
          name="basemap"
          legend="Map type"
          hideLegend
          value={settings.basemap}
          onChange={(basemap) => update({ basemap })}
          options={[
            ['topo', 'Topo'],
            ['plain', 'Plain'],
            ['satellite', 'Satellite'],
          ]}
        />
        <button type="button" className="btn btn--small" aria-pressed={tilted} onClick={() => setTilted(!tilted)}>
          <Box /> 3D
        </button>
      </div>
      {trouble === 'tiles' && (
        <p className="map__note" role="status">
          Map images are not loading. The route and profile still work.
        </p>
      )}
    </section>
  );
}
