import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { getTrail, getTrails } from '../lib/api';
import { distance, height, percent, shapeName, signTime } from '../lib/format';
import { listRoutes, loadRoute } from '../lib/library';
import { ticks } from '../lib/scale';
import { useSettings, type Units } from '../lib/settings';
import type { Analysis } from '../lib/types';
import { useTitle } from '../lib/useTitle';

const MOST = 3;
/** Line colours in fixed order. Checked for colour-blind separation on white. */
const COLOURS = ['#0b57a4', '#c4570c', '#14191b'];

interface Choice {
  key: string;
  name: string;
  href: string;
  load: () => Promise<Analysis | undefined>;
}

export default function Compare() {
  useTitle('Compare hiking routes | HikeIQ');
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [routes, setRoutes] = useState<Record<string, Analysis>>({});
  const [{ units }] = useSettings();

  useEffect(() => {
    Promise.all([listRoutes(), getTrails().catch(() => (setFailed(true), []))]).then(([mine, examples]) => {
      const all: Choice[] = [
        ...mine.map((saved) => ({
          key: `route-${saved.id}`,
          name: saved.route.name,
          href: `/route/${saved.id}`,
          load: async () => (await loadRoute(saved.id))?.route,
        })),
        ...examples.map((trail) => ({
          key: `trail-${trail.slug}`,
          name: trail.name,
          href: `/trail/${trail.slug}`,
          load: () => getTrail(trail.slug),
        })),
      ];
      setChoices(all);
      setPicked(all.slice(0, 2).map((choice) => choice.key));
    });
  }, []);

  useEffect(() => {
    for (const key of picked) {
      if (routes[key]) continue;
      choices
        ?.find((choice) => choice.key === key)
        ?.load()
        .then(
          (route) => route && setRoutes((now) => ({ ...now, [key]: route })),
          () => setFailed(true),
        );
    }
  }, [picked, choices, routes]);

  const shown = picked.flatMap((key, i) => {
    const choice = choices?.find((c) => c.key === key);
    return choice && routes[key] ? [{ ...choice, route: routes[key], colour: COLOURS[i] }] : [];
  });

  return (
    <main id="main" className="compare">
      <h1>Compare routes</h1>
      <p className="lead">Pick up to three. Your own routes appear here once you have opened them.</p>
      <fieldset className="picks">
        <legend className="sr-only">Routes to compare</legend>
        {choices?.map((choice) => {
          const at = picked.indexOf(choice.key);
          return (
            <label key={choice.key} className="pick">
              <input
                type="checkbox"
                checked={at >= 0}
                disabled={at < 0 && picked.length >= MOST}
                onChange={() =>
                  setPicked((now) => (at >= 0 ? now.filter((k) => k !== choice.key) : [...now, choice.key]))
                }
              />
              <span>{choice.name}</span>
            </label>
          );
        })}
      </fieldset>
      {failed && <p className="problem">Some routes did not load. Reload the page to try again.</p>}
      {shown.length > 0 ? (
        <>
          <Overlay shown={shown} units={units} />
          <Table shown={shown} units={units} />
        </>
      ) : (
        choices && <p className="note">Pick a route above to see it here.</p>
      )}
    </main>
  );
}

type Shown = Choice & { route: Analysis; colour: string };

/** Profiles over one distance axis, each measured from its own lowest point so that shapes compare. */
function Overlay({ shown, units }: { shown: Shown[]; units: Units }) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    if (plot.current) observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const high = width < 600 ? 260 : 320;
  const pad = { left: 58, right: 16, top: 16, bottom: 28 };
  const perX = units === 'imperial' ? 1609.344 : 1000;
  const perY = units === 'imperial' ? 0.3048 : 1;
  const longest = Math.max(...shown.map((s) => s.route.summary.distance_m));
  const tallest = Math.max(150, ...shown.map((s) => s.route.summary.highest_m - s.route.summary.lowest_m)) * 1.05;
  const x = (m: number) => pad.left + (m / longest) * (width - pad.left - pad.right);
  const y = (m: number) => high - pad.bottom - (m / tallest) * (high - pad.top - pad.bottom);
  const paths = useMemo(
    () =>
      shown.map(({ route }) => {
        const { d, ele } = route.points;
        const low = Math.min(...ele);
        const stride = Math.max(1, Math.floor(d.length / 600));
        return `M${d
          .map((v, i) =>
            i % stride === 0 || i === d.length - 1 ? `${x(v).toFixed(1)} ${y(ele[i] - low).toFixed(1)}` : '',
          )
          .filter(Boolean)
          .join('L')}`;
      }),
    // x and y follow from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown.map((s) => s.key).join(), width, high, longest, tallest],
  );

  return (
    <section className="overlay" aria-labelledby="overlay">
      <h2 id="overlay">Climbing along the way</h2>
      <p className="note">Height above each route’s lowest point.</p>
      <ul className="legend">
        {shown.map((s) => (
          <li key={s.key}>
            <i className="legend__line" style={{ background: s.colour }} />
            {s.name}
          </li>
        ))}
      </ul>
      <div ref={plot} style={{ height: high }}>
        {width > 0 && (
          <svg width={width} height={high} role="img" aria-label={`Profiles of ${shown.map((s) => s.name).join(', ')}`}>
            {ticks(0, tallest / perY, 4).map((v) => (
              <g key={v} className="axis">
                <line x1={pad.left} x2={width - pad.right} y1={y(v * perY)} y2={y(v * perY)} />
                <text x={pad.left - 8} y={y(v * perY)} dy="0.35em" textAnchor="end">
                  {Math.round(v).toLocaleString('en-GB')} {units === 'imperial' ? 'ft' : 'm'}
                </text>
              </g>
            ))}
            {ticks(0, longest / perX, Math.max(3, Math.floor(width / 110))).map((v) => (
              <text key={v} className="axis-text" x={x(v * perX)} y={high - 8} textAnchor={v ? 'middle' : 'start'}>
                {v} {units === 'imperial' ? 'mi' : 'km'}
              </text>
            ))}
            {paths.map((path, i) => (
              <path
                key={shown[i].key}
                d={path}
                fill="none"
                stroke={shown[i].colour}
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
            ))}
          </svg>
        )}
      </div>
    </section>
  );
}

function Table({ shown, units }: { shown: Shown[]; units: Units }) {
  const steep = (route: Analysis) =>
    route.steepness.filter((b) => b.from >= 20).reduce((sum, b) => sum + b.up_m + b.down_m, 0);
  const rows: [string, (route: Analysis) => string][] = [
    ['Walking time', (r) => signTime(r.summary.minutes)],
    ['Distance', (r) => distance(r.summary.distance_m, units)],
    ['Ascent', (r) => height(r.summary.ascent_m, units)],
    ['Descent', (r) => height(r.summary.descent_m, units)],
    ['Highest point', (r) => height(r.summary.highest_m, units)],
    ['Effort', (r) => `${r.effort.label}, ${r.effort.rating}`],
    ['Largest climb', (r) => (r.climbs.length ? height(Math.max(...r.climbs.map((c) => c.gain_m)), units) : 'none')],
    ['Steeper than 20\u00a0%', (r) => (steep(r) ? distance(steep(r), units) : 'none')],
    ['Steepest climb', (r) => percent(r.summary.steepest_up.grade)],
    ['Route', (r) => shapeName[r.summary.shape]],
  ];
  return (
    <div className="scroll-x" tabIndex={0} role="region" aria-label="Figures side by side">
      <table className="versus">
        <thead>
          <tr>
            <td />
            {shown.map((s) => (
              <th key={s.key} scope="col">
                <i style={{ background: s.colour }} />
                <Link href={s.href}>{s.name}</Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {shown.map((s) => (
                <td key={s.key}>{value(s.route)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
