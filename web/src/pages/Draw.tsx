import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibre from 'maplibre-gl';
import {
  Crosshair,
  LoaderCircle,
  LocateFixed,
  Repeat,
  Route,
  Search,
  Trash2,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { mapStyle, setBasemap } from '../components/RouteMap';
import { Segments } from '../components/Segments';
import { analyseLine, ServiceError } from '../lib/api';
import { distance } from '../lib/format';
import { saveRoute } from '../lib/library';
import { findPlaces, type Place } from '../lib/places';
import { useSettings } from '../lib/settings';
import { useTitle } from '../lib/useTitle';

type Point = [lng: number, lat: number];
const DRAFT = 'hikeiq.draft';

function lengthOf(points: Point[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += new maplibre.LngLat(...points[i - 1]).distanceTo(new maplibre.LngLat(...points[i]));
  }
  return total;
}

function readDraft(): Point[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(DRAFT) ?? '[]');
    return Array.isArray(stored) ? stored.filter((p) => Array.isArray(p) && p.every(Number.isFinite)) : [];
  } catch {
    return [];
  }
}

export default function Draw() {
  useTitle('Draw a hiking route | HikeIQ');
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibre.Map | null>(null);
  const markers = useRef<maplibre.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [points, setPoints] = useState<Point[]>(readDraft);
  const [past, setPast] = useState<Point[][]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [settings, update] = useSettings();
  const [, navigate] = useLocation();
  const total = lengthOf(points);

  const change = useRef((_: (now: Point[]) => Point[]) => undefined as void);
  change.current = (edit) => {
    setPast((all) => [...all.slice(-50), points]);
    setPoints(edit(points));
    setProblem(null);
  };

  useEffect(() => {
    if (!box.current) return;
    const draft = readDraft();
    let view: maplibre.Map;
    try {
      view = new maplibre.Map({
        container: box.current,
        style: mapStyle(settings.basemap),
        ...(draft.length > 1
          ? {
              bounds: draft.reduce((b, p) => b.extend(p), new maplibre.LngLatBounds()),
              fitBoundsOptions: { padding: 80, maxZoom: 14 },
            }
          : { center: draft[0] ?? [8.2, 46.6], zoom: draft.length ? 13 : 8 }),
        attributionControl: { compact: true },
      });
    } catch {
      setBroken(true);
      return;
    }
    map.current = view;
    view.addControl(new maplibre.NavigationControl({ showCompass: false }), 'bottom-right');
    view.addControl(new maplibre.ScaleControl({ maxWidth: 110 }), 'bottom-left');
    view.getCanvas().style.cursor = 'crosshair';
    view.on('click', (event) => {
      const { lng, lat } = event.lngLat.wrap();
      change.current((now) => [...now, [lng, lat]]);
    });
    view.on('load', () => {
      box.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
      view.addSource('line', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
      view.addLayer({
        id: 'line-edge',
        type: 'line',
        source: 'line',
        layout,
        paint: { 'line-color': '#14191b', 'line-width': 8 },
      });
      view.addLayer({
        id: 'line',
        type: 'line',
        source: 'line',
        layout,
        paint: { 'line-color': '#ffcc00', 'line-width': 5 },
      });
      setReady(true);
    });
    return () => {
      view.remove();
      map.current = null;
      setReady(false);
    };
    // The base map changes through its own effect below; it must not rebuild the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready && map.current) setBasemap(map.current, settings.basemap);
  }, [ready, settings.basemap]);

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT, JSON.stringify(points));
    } catch {
      // Storage is off. The line is lost on reload, nothing else.
    }
    const view = map.current;
    if (!ready || !view) return;
    (view.getSource('line') as maplibre.GeoJSONSource).setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points.length > 1 ? points : [] },
    });
    markers.current.forEach((marker) => marker.remove());
    markers.current = points.map((point, i) => {
      const element = document.createElement('div');
      element.className = `pin pin--corner${i === 0 ? ' pin--corner-first' : ''}`;
      const marker = new maplibre.Marker({ element, draggable: true }).setLngLat(point).addTo(view);
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat().wrap();
        change.current((now) => now.map((p, k) => (k === i ? [lng, lat] : p)));
      });
      // Clicking a point must not also add a new one underneath it.
      element.addEventListener('click', (event) => event.stopPropagation());
      return marker;
    });
  }, [ready, points]);

  const analyse = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const route = await analyseLine({ name: name || 'Drawn route', points: points.map(([lng, lat]) => [lat, lng]) });
      const saved = await saveRoute(route);
      try {
        sessionStorage.removeItem(DRAFT);
      } catch {
        // Nothing stored, nothing to clear.
      }
      navigate(`/route/${saved.id}`);
    } catch (error) {
      setProblem(error instanceof ServiceError ? error.message : 'The route could not be analysed. Try again.');
      setBusy(false);
    }
  };

  const here = () => {
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => map.current?.flyTo({ center: [coords.longitude, coords.latitude], zoom: 13 }),
      () => setProblem('Your browser did not share your location. Move the map by hand.'),
    );
  };

  return (
    <main id="main" className="draw">
      <div className="draw__panel">
        <h1>Draw a route</h1>
        <p>
          Click or tap the map to add points along the path. Drag a point to move it. Points are joined by straight
          lines, so follow the bends closely.
        </p>
        <PlaceSearch
          onPick={(place) => map.current?.flyTo({ center: [place.lon, place.lat], zoom: 13, essential: true })}
        />
        <p className="draw__length" role="status">
          <strong>{distance(total, settings.units)}</strong>
          <span>
            {points.length} {points.length === 1 ? 'point' : 'points'}
          </span>
        </p>
        <div className="row">
          <button
            type="button"
            className="btn btn--small"
            disabled={!past.length}
            onClick={() => {
              setPoints(past[past.length - 1]);
              setPast(past.slice(0, -1));
            }}
          >
            <Undo2 /> Undo
          </button>
          <button
            type="button"
            className="btn btn--small"
            disabled={points.length < 3}
            onClick={() => change.current((now) => [...now, now[0]])}
          >
            <Repeat /> Close the loop
          </button>
          <button
            type="button"
            className="btn btn--small"
            disabled={!points.length}
            onClick={() => change.current(() => [])}
          >
            <Trash2 /> Clear
          </button>
          <button
            type="button"
            className="btn btn--small draw__centre"
            disabled={!ready}
            onClick={() => {
              const { lng, lat } = map.current!.getCenter().wrap();
              change.current((now) => [...now, [lng, lat]]);
            }}
          >
            <Crosshair /> Add point at centre
          </button>
          <button type="button" className="btn btn--small" onClick={here}>
            <LocateFixed /> Go to my location
          </button>
        </div>
        <label className="field">
          <span>Route name</span>
          <input
            type="text"
            value={name}
            maxLength={120}
            placeholder="Drawn route"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button type="button" className="btn btn--primary" disabled={busy || total < 100} onClick={analyse}>
          {busy ? <LoaderCircle className="spin" /> : <Route />} {busy ? 'Reading heights' : 'Analyse route'}
        </button>
        {total < 100 && points.length > 0 && <p className="note">A route needs at least 100 metres.</p>}
        <div role="alert">
          {problem && (
            <p className="problem">
              <TriangleAlert /> {problem}
            </p>
          )}
        </div>
      </div>
      <section className="map" aria-label="Map for drawing">
        {broken ? (
          <p className="map__note">This browser cannot draw the map, because WebGL is turned off.</p>
        ) : (
          <>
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
            </div>
          </>
        )}
      </section>
    </main>
  );
}

/** Jumps to a place by name, so nobody has to drag the map across a continent. */
function PlaceSearch({ onPick }: { onPick: (place: Place) => void }) {
  const [found, setFound] = useState<Place[] | null>(null);
  const [note, setNote] = useState('');
  return (
    <form
      className="places"
      role="search"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('place')).trim();
        if (name.length < 2) return;
        setNote('Searching');
        try {
          const places = await findPlaces(name);
          setFound(places);
          setNote(places.length ? '' : `No place called ${name} was found. Try the nearest village.`);
        } catch {
          setFound(null);
          setNote('The place search did not answer. Move the map by hand.');
        }
      }}
    >
      <label className="field">
        <span>Find a place</span>
        <input type="search" name="place" placeholder="Village, valley or peak" minLength={2} required />
      </label>
      <button type="submit" className="btn">
        <Search /> Find
      </button>
      <p className="note" role="status">
        {note}
      </p>
      {!!found?.length && (
        <ul>
          {found.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(place);
                  setFound(null);
                }}
              >
                <strong>{place.name}</strong> {place.region}
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
