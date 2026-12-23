import { FolderOpen, LoaderCircle, PencilLine, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useOpener } from '../components/Opener';
import { Outline } from '../components/Outline';
import { getTrails } from '../lib/api';
import { distance, height, shapeName, signTime } from '../lib/format';
import { listRoutes, removeRoute, restoreRoute, type SavedRoute } from '../lib/library';
import { useSettings } from '../lib/settings';
import type { TrailEntry } from '../lib/types';
import { useTitle } from '../lib/useTitle';

export function Start() {
  useTitle('HikeIQ: walking times and climbs for GPX routes');
  return (
    <main id="main" className="start">
      <div className="start__top">
        <section className="start__open">
          <h1>Walking times and climbs for any GPX route</h1>
          <p className="lead">
            Open a route to see how long it takes on foot, where the steep parts are, and whether you finish before
            dark.
          </p>
          <OpenBox />
        </section>
        <Signpost />
      </div>
      <Saved />
    </main>
  );
}

function OpenBox() {
  const { busy, problem, browse } = useOpener();
  return (
    <div className="open-box" aria-busy={!!busy}>
      <p className="open-box__title">
        {busy ? (
          `Reading ${busy}`
        ) : (
          <>
            <span className="with-mouse">Drop a GPX file here</span>
            <span className="with-touch">Start with a GPX file</span>
          </>
        )}
      </p>
      <div className="row">
        <button type="button" className="btn btn--primary" onClick={browse} disabled={!!busy}>
          {busy ? <LoaderCircle className="spin" /> : <FolderOpen />} Open GPX file
        </button>
        <Link href="/draw" className="btn">
          <PencilLine /> Draw a route
        </Link>
      </div>
      <p className="open-box__note">Up to 20 MB. The server reads the file and does not keep it.</p>
      <div role="alert">
        {problem && (
          <p className="problem">
            <TriangleAlert /> {problem}
          </p>
        )}
      </div>
    </div>
  );
}

function Signpost() {
  const [trails, setTrails] = useState<TrailEntry[] | 'failed' | null>(null);
  const [{ units }] = useSettings();
  const load = () => {
    setTrails(null);
    getTrails().then(setTrails, () => setTrails('failed'));
  };
  useEffect(load, []);

  return (
    <section className="post" aria-labelledby="examples">
      <h2 id="examples" className="post__plate">
        Example routes
      </h2>
      {trails === 'failed' ? (
        <div className="post__failed">
          <p>The example routes did not load.</p>
          <button type="button" className="btn" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <ul>
          {trails
            ? trails.map((trail) => (
                <li key={trail.slug}>
                  <Link href={`/trail/${trail.slug}`} className="arm">
                    <span className="arm__face">
                      <span className="arm__name">
                        <strong>{trail.name}</strong>
                        <span>{trail.place}</span>
                      </span>
                      <Outline heights={trail.outline} className="arm__outline" />
                      <span className="arm__time">
                        <strong>{signTime(trail.summary.minutes)}</strong>
                        <span>
                          {distance(trail.summary.distance_m, units)}, {height(trail.summary.ascent_m, units)} up
                        </span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))
            : Array.from({ length: 5 }, (_, i) => (
                <li key={i} aria-hidden="true">
                  <span className="arm arm--empty">
                    <span className="arm__face" />
                  </span>
                </li>
              ))}
        </ul>
      )}
    </section>
  );
}

function Saved() {
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const [removed, setRemoved] = useState<SavedRoute | null>(null);
  const [{ units }] = useSettings();
  const refresh = () => listRoutes().then(setRoutes);
  useEffect(() => {
    refresh();
  }, []);

  if (!routes.length && !removed) return null;
  return (
    <section className="saved" aria-labelledby="saved">
      <h2 id="saved">Your routes</h2>
      <p className="note">Kept in this browser only. Clearing its site data removes them.</p>
      <div role="status">
        {removed && (
          <p className="undo">
            Removed {removed.route.name}.
            <button
              type="button"
              className="link"
              onClick={async () => {
                await restoreRoute(removed);
                setRemoved(null);
                refresh();
              }}
            >
              <Undo2 /> Put it back
            </button>
          </p>
        )}
      </div>
      {routes.length > 0 && (
        <table className="saved__table">
          <thead>
            <tr>
              <th scope="col">Route</th>
              <th scope="col">Walking time</th>
              <th scope="col">Distance</th>
              <th scope="col">Ascent</th>
              <th scope="col">Effort</th>
              <th scope="col">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {routes.map((saved) => {
              const { name, summary, effort } = saved.route;
              return (
                <tr key={saved.id}>
                  <th scope="row">
                    <Link href={`/route/${saved.id}`}>{name}</Link>
                    <span>{shapeName[summary.shape]}</span>
                  </th>
                  <td data-label="Walking time">{signTime(summary.minutes)}</td>
                  <td data-label="Distance">{distance(summary.distance_m, units)}</td>
                  <td data-label="Ascent">{height(summary.ascent_m, units)}</td>
                  <td data-label="Effort">{effort.label}</td>
                  <td>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${name}`}
                      onClick={async () => {
                        await removeRoute(saved.id);
                        setRemoved(saved);
                        refresh();
                      }}
                    >
                      <Trash2 />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
