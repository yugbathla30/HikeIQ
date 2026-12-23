import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useCursor, type Cursor } from '../lib/cursor';
import { clock, distance, duration, height, percent } from '../lib/format';
import { BANDS, bandLabel, bandOf, GRADE_COLOURS } from '../lib/grade';
import type { Plan } from '../lib/plan';
import { nearest, thin, ticks } from '../lib/scale';
import type { Units } from '../lib/settings';
import type { Analysis } from '../lib/types';
import type { Range } from './RouteMap';

const MARGIN = { top: 40, right: 16, bottom: 26, left: 58 };

interface Frame {
  width: number;
  height: number;
  x: (metres: number) => number;
  y: (metres: number) => number;
  /** Distance under a horizontal position. */
  at: (px: number) => number;
  bottom: number;
}

function frame(route: Analysis, [from, to]: Range, width: number, high: number): Frame {
  const { d, ele } = route.points;
  let low = Infinity;
  let top = -Infinity;
  for (let i = from; i <= to; i++) {
    low = Math.min(low, ele[i]);
    top = Math.max(top, ele[i]);
  }
  // Never stretch a small rise into a mountain: show at least 120 m of height.
  const spare = Math.max(0, 120 - (top - low)) / 2;
  const pad = (top - low) * 0.08 + spare;
  [low, top] = [low - pad, top + pad];
  const [left, right] = [MARGIN.left, width - MARGIN.right];
  const bottom = high - MARGIN.bottom;
  const span = d[to] - d[from] || 1;
  return {
    width,
    height: high,
    bottom,
    x: (m) => left + ((m - d[from]) / span) * (right - left),
    y: (m) => bottom - ((m - low) / (top - low)) * (bottom - MARGIN.top),
    at: (px) => d[from] + ((px - left) / (right - left)) * span,
  };
}

/** The drawing itself. Redrawn only when the route, the zoom or the size changes. */
const Drawing = memo(function Drawing({
  route,
  view,
  box,
  units,
}: {
  route: Analysis;
  view: Range;
  box: Frame;
  units: Units;
}) {
  const { d, ele, grade } = route.points;
  const clip = useId();
  const { areas, ridge } = useMemo(() => {
    const picked = thin(view[0], view[1], box.width);
    const point = (i: number) => `${box.x(d[i]).toFixed(1)} ${box.y(ele[i]).toFixed(1)}`;
    const areas: { band: number; path: string }[] = [];
    let from = 0;
    for (let k = 1; k < picked.length; k++) {
      const last = k === picked.length - 1;
      if (!last && bandOf(grade[picked[k + 1]]) === bandOf(grade[picked[k]])) continue;
      const run = picked.slice(from, k + 1);
      areas.push({
        band: bandOf(grade[picked[k]]),
        path: `M${box.x(d[run[0]]).toFixed(1)} ${box.bottom}L${run.map(point).join('L')}V${box.bottom}Z`,
      });
      from = k;
    }
    return { areas, ridge: `M${picked.map(point).join('L')}` };
  }, [d, ele, grade, view, box]);

  const perX = units === 'imperial' ? 1609.344 : 1000;
  const perY = units === 'imperial' ? 0.3048 : 1;
  const [left, right] = [MARGIN.left, box.width - MARGIN.right];
  const yLow = ele.slice(view[0], view[1] + 1).reduce((a, b) => Math.min(a, b));
  const invert = (px: number) => {
    // Two known heights are enough to read the axis backwards.
    const [y0, y1] = [box.y(0), box.y(100)];
    return ((px - y0) / (y1 - y0)) * 100;
  };
  const xTicks = ticks(d[view[0]] / perX, d[view[1]] / perX, Math.max(3, Math.floor((right - left) / 95)));
  const yTicks = ticks(Math.max(invert(box.bottom), yLow - 200) / perY, invert(MARGIN.top) / perY, 3);

  return (
    <g>
      <clipPath id={clip}>
        <rect x={left} y={0} width={right - left} height={box.height} />
      </clipPath>
      {yTicks.map((v) => (
        <g key={v} className="axis">
          <line x1={left} x2={right} y1={box.y(v * perY)} y2={box.y(v * perY)} />
          <text x={left - 8} y={box.y(v * perY)} dy="0.35em" textAnchor="end">
            {Math.round(v).toLocaleString('en-GB')}
          </text>
        </g>
      ))}
      <g clipPath={`url(#${clip})`}>
        {areas.map((area, i) => (
          <path
            key={i}
            d={area.path}
            fill={GRADE_COLOURS[area.band]}
            stroke={GRADE_COLOURS[area.band]}
            strokeWidth="0.6"
          />
        ))}
        <path d={ridge} className="ridge" />
        {route.climbs.map((climb, i) => {
          const x0 = Math.max(left, box.x(d[climb.from]));
          const x1 = Math.min(right, box.x(d[climb.to]));
          if (x1 - x0 < 14) return null;
          const wide = x1 - x0 > 118;
          return (
            <g key={climb.from} className="bracket">
              <path d={`M${x0 + 1} 30v-6H${x1 - 1}v6`} />
              <text x={(x0 + x1) / 2} y={18} textAnchor="middle">
                {wide ? `Climb ${i + 1}, ${height(climb.gain_m, units)}` : i + 1}
              </text>
            </g>
          );
        })}
      </g>
      <text className="axis-text" x={left - 8} y={box.bottom + 18} textAnchor="end">
        {units === 'imperial' ? 'mi' : 'km'}
      </text>
      {xTicks.map((v) => (
        <text key={v} className="axis-text" x={box.x(v * perX)} y={box.bottom + 18} textAnchor="middle">
          {Number(v.toFixed(2))}
        </text>
      ))}
    </g>
  );
});

function Pointer({
  route,
  box,
  cursor,
  plan,
  start,
  units,
}: {
  route: Analysis;
  box: Frame;
  cursor: Cursor;
  plan: Plan;
  start: number;
  units: Units;
}) {
  const i = useCursor(cursor);
  if (i === null) return null;
  const { d, ele, grade } = route.points;
  const x = box.x(d[i]);
  if (x < MARGIN.left - 1 || x > box.width - MARGIN.right + 1) return null;
  const right = x > box.width / 2;
  return (
    <>
      <svg className="profile__layer" width={box.width} height={box.height} aria-hidden="true">
        <line className="crosshair" x1={x} x2={x} y1={MARGIN.top - 6} y2={box.bottom} />
        <circle className="crosshair-dot" cx={x} cy={box.y(ele[i])} r="5.5" />
      </svg>
      <dl className="tip" style={right ? { right: box.width - x + 12 } : { left: x + 12 }}>
        <div>
          <dt>Height</dt>
          <dd>{height(ele[i], units)}</dd>
        </div>
        <div>
          <dt>Slope</dt>
          <dd>
            {grade[i] > 0.5 ? '+' : ''}
            {percent(grade[i])}
          </dd>
        </div>
        <div>
          <dt>At</dt>
          <dd>{distance(d[i], units)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{clock(start + plan.arrival(i))}</dd>
        </div>
      </dl>
    </>
  );
}

/** Marks a stretch by fading everything outside it, so its steepness colours stay true. */
function Chosen({ left, right, box }: { left: number; right: number; box: Frame }) {
  const [low, high] = [MARGIN.left, box.width - MARGIN.right];
  const clamp = (x: number) => Math.min(high, Math.max(low, x));
  const [a, b] = [clamp(left), clamp(right)];
  const top = MARGIN.top - 6;
  const tall = box.bottom - top;
  return (
    <g className="chosen">
      <rect x={low} width={a - low} y={top} height={tall} />
      <rect x={b} width={high - b} y={top} height={tall} />
      {left >= low && <line x1={a} x2={a} y1={top} y2={box.bottom} />}
      {right <= high && <line x1={b} x2={b} y1={top} y2={box.bottom} />}
    </g>
  );
}

interface Props {
  route: Analysis;
  cursor: Cursor;
  range: Range | null;
  onRange: (range: Range | null) => void;
  plan: Plan;
  /** Start time in minutes after midnight. */
  start: number;
  units: Units;
}

export function Profile({ route, cursor, range, onRange, plan, start, units }: Props) {
  const { d, ele, up, down, min } = route.points;
  const whole = useMemo<Range>(() => [0, d.length - 1], [d]);
  const [view, setView] = useState<Range>(whole);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const plot = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; px: number; moved: boolean } | null>(null);
  const zoomed = view[0] !== whole[0] || view[1] !== whole[1];

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize([Math.floor(entry.contentRect.width), Math.floor(entry.contentRect.height)]),
    );
    if (plot.current) observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const box = useMemo(() => (size[0] > 0 && size[1] > 0 ? frame(route, view, ...size) : null), [route, view, size]);

  const sampleAt = (event: PointerEvent) => {
    const px = event.clientX - plot.current!.getBoundingClientRect().left;
    return Math.min(view[1], Math.max(view[0], nearest(d, box!.at(px))));
  };
  const select = (a: number, b: number) => onRange(a === b ? null : a < b ? [a, b] : [b, a]);

  const onKey = (event: KeyboardEvent) => {
    const now = cursor.get() ?? view[0];
    const stride = Math.max(1, Math.round((view[1] - view[0]) / 100));
    const moves: Record<string, number> = {
      ArrowRight: now + stride,
      ArrowLeft: now - stride,
      PageUp: now + stride * 10,
      PageDown: now - stride * 10,
      Home: view[0],
      End: view[1],
    };
    if (event.key === 'Escape') {
      onRange(null);
      setView(whole);
    } else if (event.key in moves) {
      const next = Math.min(view[1], Math.max(view[0], moves[event.key]));
      if (event.shiftKey) {
        // Grow the selection from the edge that is not being moved.
        const anchor = range ? (range[0] === now ? range[1] : range[0]) : now;
        select(anchor, next);
      }
      cursor.set(next);
    } else return;
    event.preventDefault();
  };

  const chosen = range && {
    length: d[range[1]] - d[range[0]],
    up: up[range[1]] - up[range[0]],
    down: down[range[1]] - down[range[0]],
    minutes: ((min[range[1]] - min[range[0]]) / route.summary.minutes) * plan.walking,
    grade: ((ele[range[1]] - ele[range[0]]) / Math.max(1, d[range[1]] - d[range[0]])) * 100,
  };

  return (
    <section className="profile" aria-labelledby="profile-title">
      <header className="profile__head">
        <h2 id="profile-title">Elevation profile</h2>
        {chosen && range ? (
          <div className="profile__chosen">
            <p role="status">
              <strong>
                {distance(d[range[0]], units)} to {distance(d[range[1]], units)}
              </strong>
              <span>{distance(chosen.length, units)} long</span>
              <span>{height(chosen.up, units)} up</span>
              <span>{height(chosen.down, units)} down</span>
              <span>{percent(chosen.grade)} on average</span>
              <span>{duration(chosen.minutes)}</span>
            </p>
            {zoomed ? (
              <button type="button" className="btn btn--small" onClick={() => setView(whole)}>
                <ZoomOut /> Whole route
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--small"
                disabled={range[1] - range[0] < 8}
                onClick={() => {
                  const pad = Math.round((range[1] - range[0]) * 0.08);
                  setView([Math.max(0, range[0] - pad), Math.min(whole[1], range[1] + pad)]);
                }}
              >
                <ZoomIn /> Zoom to stretch
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Clear selection"
              onClick={() => {
                onRange(null);
                setView(whole);
              }}
            >
              <X />
            </button>
          </div>
        ) : (
          <>
            <p className="profile__hint">Drag across the profile to measure a stretch.</p>
            <Legend />
          </>
        )}
      </header>
      <div
        ref={plot}
        className="profile__plot"
        role="slider"
        tabIndex={0}
        aria-label="Position along the route. Arrow keys move, Shift and arrow keys select a stretch, Escape clears."
        aria-valuemin={0}
        aria-valuemax={Math.round(d[whole[1]])}
        aria-valuenow={0}
        onKeyDown={onKey}
        onBlur={() => cursor.set(null)}
        onPointerDown={(event) => {
          if (!box || event.button !== 0) return;
          const from = sampleAt(event);
          drag.current = { from, px: event.clientX, moved: false };
          if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId);
          cursor.set(from);
        }}
        onPointerMove={(event) => {
          if (!box) return;
          const i = sampleAt(event);
          cursor.set(i);
          const held = drag.current;
          if (!held || event.pointerType !== 'mouse') return;
          held.moved ||= Math.abs(event.clientX - held.px) > 5;
          if (held.moved) select(held.from, i);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        // A finger leaves as soon as it lifts. Its reading stays until the next tap.
        onPointerLeave={(event) => event.pointerType === 'mouse' && !drag.current && cursor.set(null)}
      >
        <SliderValue route={route} cursor={cursor} plot={plot} units={units} />
        {box && (
          <>
            <svg width={box.width} height={box.height} aria-hidden="true">
              <Drawing route={route} view={view} box={box} units={units} />
              {range && <Chosen left={box.x(d[range[0]])} right={box.x(d[range[1]])} box={box} />}
            </svg>
            <Pointer route={route} box={box} cursor={cursor} plan={plan} start={start} units={units} />
          </>
        )}
      </div>
    </section>
  );
}

/** Keeps the slider's spoken value in step with the cursor, without redrawing the chart. */
function SliderValue({
  route,
  cursor,
  plot,
  units,
}: {
  route: Analysis;
  cursor: Cursor;
  plot: React.RefObject<HTMLDivElement | null>;
  units: Units;
}) {
  const i = useCursor(cursor) ?? 0;
  useEffect(() => {
    const { d, ele, grade } = route.points;
    plot.current?.setAttribute('aria-valuenow', String(Math.round(d[i])));
    plot.current?.setAttribute(
      'aria-valuetext',
      `${distance(d[i], units)} from the start, height ${height(ele[i], units)}, slope ${percent(grade[i])}`,
    );
  }, [i, plot, route, units]);
  return null;
}

export function Legend() {
  return (
    <ul className="legend" aria-label="Steepness colours">
      {BANDS.map((band, i) => (
        <li key={band.from}>
          <i style={{ background: GRADE_COLOURS[i] }} />
          {bandLabel(band)}
        </li>
      ))}
    </ul>
  );
}

/** A still profile for the printed route card. */
export function StillProfile({
  route,
  units,
  width = 720,
  high = 190,
}: {
  route: Analysis;
  units: Units;
  width?: number;
  high?: number;
}) {
  const whole = useMemo<Range>(() => [0, route.points.d.length - 1], [route]);
  const box = useMemo(() => frame(route, whole, width, high), [route, whole, width, high]);
  return (
    <svg viewBox={`0 0 ${width} ${high}`} width="100%" role="img" aria-label="Elevation profile">
      <Drawing route={route} view={whole} box={box} units={units} />
    </svg>
  );
}
