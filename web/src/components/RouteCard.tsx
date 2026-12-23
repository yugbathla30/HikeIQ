import type { Day } from './DayPlan';
import { Legend, StillProfile } from './Profile';
import { clock, distance, duration, height, shapeName, signTime } from '../lib/format';
import type { Plan } from '../lib/plan';
import type { Units } from '../lib/settings';
import type { Analysis } from '../lib/types';
import { destinations } from './Sign';

/** One printed page to carry: times, climbs and the profile. Hidden on screen. */
export function RouteCard({
  route,
  plan,
  day,
  start,
  units,
}: {
  route: Analysis;
  plan: Plan;
  day: Day;
  start: number;
  units: Units;
}) {
  const { points, summary } = route;
  const stops = [
    { at: 0, name: 'Start' },
    ...route.climbs.flatMap((c, i) => [
      { at: c.from, name: `Climb ${i + 1}: ${height(c.gain_m, units)} up in ${distance(c.length_m, units)}` },
      { at: c.to, name: `Top of climb ${i + 1}` },
    ]),
    ...destinations(route),
  ]
    .sort((a, b) => a.at - b.at)
    .filter((stop, i, all) => i === 0 || points.d[stop.at] - points.d[all[i - 1].at] > 30 || i === all.length - 1);
  const date = new Date(`${day.date}T12:00:00Z`).toLocaleDateString('en-GB', { dateStyle: 'full', timeZone: 'UTC' });

  return (
    <article className="card-print">
      <h1>{route.name}</h1>
      <p>
        {[route.place, date].filter(Boolean).join(', ')}. {signTime(plan.walking)} of walking, {duration(plan.resting)}{' '}
        of breaks.
      </p>
      <p>
        {shapeName[summary.shape]}, {distance(summary.distance_m, units)}, {height(summary.ascent_m, units)} up,{' '}
        {height(summary.descent_m, units)} down. Effort: {route.effort.label.toLowerCase()}.
        {day.sun && ` Sunrise ${clock(day.sun.rise)}, sunset ${clock(day.sun.set)}.`}
      </p>
      <StillProfile route={route} units={units} />
      <Legend />
      <table>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Place</th>
            <th scope="col">Distance</th>
            <th scope="col">Height</th>
            <th scope="col">Actual</th>
          </tr>
        </thead>
        <tbody>
          {stops.map((stop) => (
            <tr key={`${stop.at}-${stop.name}`}>
              <td>{clock(start + plan.arrival(stop.at))}</td>
              <td>{stop.name}</td>
              <td>{distance(points.d[stop.at], units)}</td>
              <td>{height(points.ele[stop.at], units)}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Times are estimates and include breaks. Turn back if you fall well behind them. Emergency number here:{' '}
        <span className="card-print__blank" />
      </p>
    </article>
  );
}
