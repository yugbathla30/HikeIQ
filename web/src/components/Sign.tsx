import { height, signTime } from '../lib/format';
import type { Plan } from '../lib/plan';
import type { Units } from '../lib/settings';
import type { Analysis } from '../lib/types';

/** The places a signpost would name: up to three, nearest first, each with its walking time. */
export function destinations(route: Analysis) {
  const last = route.points.d.length - 1;
  const { summary } = route;
  const end = summary.shape === 'one-way' ? 'Finish' : 'Back at the start';
  const inner = last * 0.04;
  const stops = route.waypoints
    .filter((w) => w.at > inner && w.at < last - inner)
    .slice(0, 2)
    .map((w) => ({ at: w.at, name: w.name }));
  if (stops.length < 2 && summary.highest_at > inner && summary.highest_at < last - inner) {
    stops.push({ at: summary.highest_at, name: 'Highest point' });
  } else if (!stops.length && summary.shape === 'there-and-back') {
    stops.push({ at: Math.round(last / 2), name: 'Turning point' });
  }
  return [...stops.sort((a, b) => a.at - b.at), { at: last, name: end }];
}

/** The route's answer in the form hikers know from the trail: where to, and how long on foot. */
export function Sign({ route, plan, units }: { route: Analysis; plan: Plan; units: Units }) {
  const stops = destinations(route);
  return (
    <div className="sign">
      <ul>
        {stops.map((stop, i) => (
          <li key={stop.at} className={i === stops.length - 1 ? 'sign__end' : undefined}>
            <span>
              {stop.name} <small>{height(route.points.ele[stop.at], units)}</small>
            </span>
            <strong>{signTime((route.points.min[stop.at] / route.summary.minutes) * plan.walking)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
