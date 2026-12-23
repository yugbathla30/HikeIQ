import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { sunTimes, tomorrowIn, zoneOffset } from '../lib/daylight';
import { clock, duration, height } from '../lib/format';
import { PACES, parseClock, pickPace, recordedFactor, type Plan } from '../lib/plan';
import { useSettings, type Pace } from '../lib/settings';
import type { Analysis } from '../lib/types';
import { FORECAST_DAYS, forecast, sky, type Hour } from '../lib/weather';
import { Segments } from './Segments';
import { destinations } from './Sign';

export interface Day {
  zone: string;
  date: string;
  /** Sunrise and sunset in local minutes after midnight; null when the sun does neither that day. */
  sun: { rise: number; set: number } | null;
  polar: 'day' | 'night' | null;
}

/** Local time zone, date and daylight at the start of the route. */
export function useDay(route: Analysis) {
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [picked, setPicked] = useState<string | null>(null);
  const lat = route.points.lat[0];
  const lon = route.points.lon[0];
  useEffect(() => {
    let live = true;
    // The zone table is 100 kB, so it loads after the page is up.
    import('@photostructure/tz-lookup')
      .then(({ default: lookup }) => live && setZone(lookup(lat, lon)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lat, lon]);
  const date = picked ?? tomorrowIn(zone);
  const day = useMemo<Day>(() => {
    const sun = sunTimes(date, lat, lon);
    if (sun.polar) return { zone, date, sun: null, polar: sun.polar };
    const offset = zoneOffset(date, zone);
    return { zone, date, sun: { rise: sun.rise + offset, set: sun.set + offset }, polar: null };
  }, [date, lat, lon, zone]);
  return [day, setPicked] as const;
}

export function DayPlan({
  route,
  plan,
  day,
  onDate,
}: {
  route: Analysis;
  plan: Plan;
  day: Day;
  onDate: (date: string) => void;
}) {
  const [settings, update] = useSettings();
  const start = parseClock(settings.start);
  const recorded = recordedFactor(route);
  const paces: [Pace, string][] = [
    ['relaxed', PACES.relaxed.label],
    ['sign', PACES.sign.label],
    ['brisk', PACES.brisk.label],
    ...(recorded ? ([['recorded', 'As recorded']] as [Pace, string][]) : []),
  ];
  const pace = pickPace(route, settings.pace);

  return (
    <section className="block" aria-labelledby="day">
      <h2 id="day">Your day</h2>
      <div className="fields">
        <label className="field">
          <span>Date</span>
          <input type="date" value={day.date} required onChange={(e) => e.target.value && onDate(e.target.value)} />
        </label>
        <label className="field">
          <span>Start time</span>
          <input
            type="time"
            value={settings.start}
            required
            onChange={(e) => e.target.value && update({ start: e.target.value })}
          />
        </label>
      </div>
      <Segments name="pace" legend="Pace" value={pace} options={paces} onChange={(value) => update({ pace: value })} />
      <p className="note">{paceNote(pace, route, recorded)}</p>
      <Segments
        name="breaks"
        legend="Breaks for each hour of walking"
        value={settings.breaks}
        options={[
          [0, 'None'],
          [5, '5 min'],
          [10, '10 min'],
          [15, '15 min'],
        ]}
        onChange={(breaks) => update({ breaks })}
      />
      <Daylight route={route} plan={plan} day={day} start={start} />
      <Forecast route={route} plan={plan} day={day} start={start} />
    </section>
  );
}

function paceNote(pace: Pace, route: Analysis, recorded: number | null) {
  if (pace === 'recorded' && recorded && route.recording) {
    const share = Math.round(Math.abs(1 - recorded) * 100);
    const side = recorded < 1 ? 'less' : 'more';
    return `The recording shows ${duration(route.recording.moving_minutes)} of walking, ${share}\u00a0% ${side} than the signpost time.`;
  }
  if (pace === 'relaxed') return 'A quarter longer than the signpost time.';
  if (pace === 'brisk') return 'A fifth shorter than the signpost time.';
  return 'The time a Swiss signpost would give for this route.';
}

function Daylight({ route, plan, day, start }: { route: Analysis; plan: Plan; day: Day; start: number }) {
  const finish = start + plan.total;
  const { sun } = day;
  const stops = destinations(route);
  const rows = [
    { time: start, label: 'Set out', kind: 'walk' },
    ...stops.map((stop, i) => ({
      time: start + plan.arrival(stop.at),
      label: stop.name,
      kind: i === stops.length - 1 ? 'end' : 'walk',
    })),
  ];

  // The bar covers the daylight and the walk, whichever reaches further.
  const from = Math.min(start, sun?.rise ?? start) - 30;
  const to = Math.max(finish, sun?.set ?? finish) + 30;
  const place = (minutes: number) => `${((minutes - from) / (to - from)) * 100}%`;

  return (
    <>
      <div className="day-bar" aria-hidden="true">
        {sun && (
          <i className="day-bar__light" style={{ left: place(sun.rise), right: `calc(100% - ${place(sun.set)})` }} />
        )}
        {day.polar === 'day' && <i className="day-bar__light" style={{ left: 0, right: 0 }} />}
        <i className="day-bar__walk" style={{ left: place(start), right: `calc(100% - ${place(finish)})` }} />
      </div>
      {sun && (
        <p className="day-ends">
          <span>Sunrise {clock(sun.rise)}</span>
          <span>Sunset {clock(sun.set)}</span>
        </p>
      )}
      <ol className="times">
        {rows.map((row) => (
          <li key={row.label} data-kind={row.kind}>
            <time>{clock(row.time)}</time>
            <span>{row.label}</span>
          </li>
        ))}
      </ol>
      <Verdict day={day} start={start} finish={finish} total={plan.total} />
    </>
  );
}

function Verdict({ day, start, finish, total }: { day: Day; start: number; finish: number; total: number }) {
  if (day.polar === 'day') {
    return (
      <p className="verdict" data-state="good">
        <CircleCheck /> The sun does not set here on this date.
      </p>
    );
  }
  if (!day.sun) {
    return (
      <p className="verdict" data-state="bad">
        <TriangleAlert /> The sun does not rise here on this date. Plan the whole walk by head torch.
      </p>
    );
  }
  const spare = day.sun.set - finish;
  const latest = day.sun.set - 60 - total;
  if (spare < 0) {
    const fits = latest >= day.sun.rise - 30;
    return (
      <p className="verdict" data-state="bad">
        <TriangleAlert /> You finish {duration(-spare)} after sunset.{' '}
        {fits
          ? `Set out by ${clock(latest)} to be back an hour before dark.`
          : 'There is not enough daylight for this route on one day.'}
      </p>
    );
  }
  if (start < day.sun.rise - 30) {
    return (
      <p className="verdict" data-state="care">
        <CircleAlert /> You set out {duration(day.sun.rise - start)} before sunrise. Take a head torch.
      </p>
    );
  }
  if (spare < 60) {
    return (
      <p className="verdict" data-state="care">
        <CircleAlert /> You finish {duration(spare)} before sunset. Set out by {clock(latest)} to keep an hour in hand.
      </p>
    );
  }
  return (
    <p className="verdict" data-state="good">
      <CircleCheck /> You finish {duration(spare)} before sunset. The latest start that leaves an hour is{' '}
      {clock(latest)}.
    </p>
  );
}

function Forecast({ route, plan, day, start }: { route: Analysis; plan: Plan; day: Day; start: number }) {
  const at = route.summary.highest_at;
  const { lat, lon, ele } = route.points;
  const [{ units }] = useSettings();
  const [hours, setHours] = useState<Hour[] | 'loading' | 'failed'>('loading');
  const ahead = (Date.parse(day.date) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000;
  const covered = ahead >= 0 && ahead < FORECAST_DAYS;

  useEffect(() => {
    if (!covered) return;
    const stop = new AbortController();
    setHours('loading');
    forecast(lat[at], lon[at], ele[at], day.date, stop.signal).then(setHours, () => {
      if (!stop.signal.aborted) setHours('failed');
    });
    return () => stop.abort();
  }, [lat, lon, ele, at, day.date, covered]);

  const title = <h3>Weather at the highest point, {height(ele[at], units)}</h3>;
  if (!covered) {
    return (
      <div className="weather">
        {title}
        <p className="note">
          {ahead < 0
            ? 'This date has passed.'
            : `Forecasts reach ${FORECAST_DAYS} days ahead. Pick a nearer date to see one.`}
        </p>
      </div>
    );
  }
  if (hours === 'failed') {
    return (
      <div className="weather">
        {title}
        <p className="note">The forecast did not load. Check your local mountain forecast before you go.</p>
      </div>
    );
  }
  const first = Math.floor(start / 60);
  const last = Math.min(23, Math.floor((start + plan.total) / 60));
  const shown = hours === 'loading' ? [] : hours.filter((h) => h.hour >= first && h.hour <= last);
  const storm = shown.some((h) => h.code >= 95);
  const temperature = (c: number) => (units === 'imperial' ? `${Math.round(c * 1.8 + 32)}°F` : `${Math.round(c)}°C`);
  const wind = (kmh: number) =>
    units === 'imperial' ? `${Math.round(kmh / 1.609)}\u00a0mph` : `${Math.round(kmh)}\u00a0km/h`;

  return (
    <div className="weather" aria-busy={hours === 'loading'}>
      {title}
      {storm && (
        <p className="verdict" data-state="bad">
          <TriangleAlert /> Thunderstorms are forecast while you are out.
        </p>
      )}
      {hours === 'loading' ? (
        <div className="weather__wait" />
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Hour</th>
              <th scope="col">Sky</th>
              <th scope="col">Temp.</th>
              <th scope="col">Rain</th>
              <th scope="col">Gusts</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((h) => (
              <tr key={h.hour}>
                <th scope="row">{String(h.hour).padStart(2, '0')}:00</th>
                <td>{sky(h.code)}</td>
                <td>{temperature(h.temperature)}</td>
                <td>{h.rainChance === null ? `${h.rain}\u00a0mm` : `${h.rainChance}\u00a0%`}</td>
                <td>{wind(h.gust)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="note">
        Forecast by <a href="https://open-meteo.com/">Open-Meteo</a>.
      </p>
    </div>
  );
}
