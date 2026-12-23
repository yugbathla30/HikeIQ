import { Info } from 'lucide-react';
import { Link } from 'wouter';
import { distance, duration, height, percent } from '../lib/format';
import { bandLabel, GRADE_COLOURS } from '../lib/grade';
import { energy, paceFactor, water, type Plan } from '../lib/plan';
import { useSettings, type Units } from '../lib/settings';
import type { Analysis } from '../lib/types';
import type { Range } from './RouteMap';

export function Facts({ route, units }: { route: Analysis; units: Units }) {
  const s = route.summary;
  const facts = [
    ['Distance', distance(s.distance_m, units)],
    ['Ascent', height(s.ascent_m, units)],
    ['Descent', height(s.descent_m, units)],
    ['Highest', height(s.highest_m, units)],
    ['Lowest', height(s.lowest_m, units)],
    ['Steepest', percent(Math.max(s.steepest_up.grade, -s.steepest_down.grade))],
  ];
  return (
    <dl className="facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const LEVELS = ['Easy', 'Moderate', 'Demanding', 'Strenuous', 'Very strenuous'] as const;

export function Effort({ route }: { route: Analysis }) {
  const { rating, label } = route.effort;
  // Each level is 50 points wide on the scale; the last one is open-ended.
  const place = Math.min(rating, 245) / 250;
  return (
    <section className="block" aria-labelledby="effort">
      <h2 id="effort">
        Effort: {label.toLowerCase()} <span className="quiet">{rating} points</span>
      </h2>
      <div
        className="effort"
        role="img"
        aria-label={`${rating} points: ${label}. Levels change at 50, 100, 150 and 200.`}
      >
        <i className="effort__mark" style={{ left: `${place * 100}%` }} />
        {LEVELS.map((name) => (
          <span key={name} data-on={name === label || undefined}>
            {name}
          </span>
        ))}
      </div>
      <p className="note">
        Worked out from distance and ascent alone, with Shenandoah National Park’s formula. It cannot see exposure,
        loose ground, snow or river crossings. <Link href="/method#effort">How it is worked out</Link>
      </p>
    </section>
  );
}

interface ClimbsProps {
  route: Analysis;
  units: Units;
  range: Range | null;
  onRange: (range: Range | null) => void;
  plan: Plan;
}

export function Climbs({ route, units, range, onRange, plan }: ClimbsProps) {
  const { climbs, points, summary } = route;
  return (
    <section className="block" aria-labelledby="climbs">
      <h2 id="climbs">{climbs.length === 1 ? 'One climb' : climbs.length ? `${climbs.length} climbs` : 'Climbs'}</h2>
      {climbs.length ? (
        <ol className="climbs">
          {climbs.map((climb, i) => {
            const on = range?.[0] === climb.from && range[1] === climb.to;
            return (
              <li key={climb.from}>
                <button type="button" aria-pressed={on} onClick={() => onRange(on ? null : [climb.from, climb.to])}>
                  <b>{i + 1}</b>
                  <span>
                    <strong>
                      {height(climb.gain_m, units)} up in {distance(climb.length_m, units)}
                    </strong>
                    <span>
                      From {distance(points.d[climb.from], units)}, about{' '}
                      {duration((climb.minutes / summary.minutes) * plan.walking)}
                    </span>
                  </span>
                  <span className="climbs__grade">
                    <strong>{percent(climb.grade)}</strong>
                    <span>steepest {percent(climb.steepest)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="note">No single rise reaches {height(40, units)}.</p>
      )}
    </section>
  );
}

export function Steepness({ route, units }: { route: Analysis; units: Units }) {
  const most = Math.max(...route.steepness.map((b) => Math.max(b.up_m, b.down_m)));
  const { steepest_up, steepest_down } = route.summary;
  const bar = (metres: number, i: number) =>
    metres > 0 && <i style={{ width: `${(metres / most) * 100}%`, background: GRADE_COLOURS[i] }} />;
  return (
    <section className="block" aria-labelledby="steepness">
      <h2 id="steepness">Steepness</h2>
      <table className="steep">
        <thead>
          <tr>
            <th scope="col">Downhill</th>
            <th scope="col">Slope</th>
            <th scope="col">Uphill</th>
          </tr>
        </thead>
        <tbody>
          {route.steepness.map((band, i) => (
            <tr key={band.from}>
              <td>
                <span>{band.down_m ? distance(band.down_m, units) : 'none'}</span>
                {bar(band.down_m, i)}
              </td>
              <th scope="row">{bandLabel(band)}</th>
              <td>
                {bar(band.up_m, i)}
                <span>{band.up_m ? distance(band.up_m, units) : 'none'}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">
        Steepest {distance(100, units)}: {percent(steepest_up.grade)} up, {percent(Math.abs(steepest_down.grade))} down.
      </p>
    </section>
  );
}

export function FoodAndWater({ route, plan }: { route: Analysis; plan: Plan }) {
  const [settings, update] = useSettings();
  const kilos = settings.units === 'metric';
  const show = (kg: number) => Math.round(kilos ? kg : kg * 2.20462);
  const read = (text: string) => (kilos ? Number(text) : Number(text) / 2.20462);
  const burned = energy(route.points, paceFactor(route, settings.pace), settings.weight, settings.pack);
  const litres = water(plan.walking);
  const fields = [
    ['weight', 'Your weight', 30, 200],
    ['pack', 'Your pack', 0, 40],
  ] as const;
  return (
    <section className="block" aria-labelledby="food">
      <h2 id="food">Food and water</h2>
      <div className="fields">
        {fields.map(([key, label, low, high]) => (
          <label className="field" key={`${key}-${settings.units}`}>
            <span>
              {label}, {kilos ? 'kg' : 'lb'}
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={show(low)}
              max={show(high)}
              defaultValue={show(settings[key])}
              onChange={(event) => {
                const value = read(event.target.value);
                if (event.target.value && value >= low && value <= high) update({ [key]: value });
              }}
              onBlur={(event) => {
                // Anything out of range goes back to the last value that counted.
                event.target.value = String(show(settings[key]));
              }}
            />
          </label>
        ))}
      </div>
      <p className="amounts">
        <strong>{(Math.round(burned / 50) * 50).toLocaleString('en-GB')} kcal</strong> while walking,{' '}
        <strong>{kilos ? `${litres} l` : `${Math.round(litres * 33.814)} fl oz`}</strong> of water.
      </p>
      <p className="note">
        Water is counted at half a litre for each hour of walking. Take more in heat.{' '}
        <Link href="/method#energy">About these figures</Link>
      </p>
    </section>
  );
}

/** Things about this file that change how far its figures can be trusted. */
export function Notices({ route, units }: { route: Analysis; units: Units }) {
  const { summary, elevation } = route;
  const notes: string[] = [];
  if (summary.gap_m > 100) {
    notes.push(
      `The recording has gaps that add up to ${distance(summary.gap_m, units)}. They are not counted in the distance or time.`,
    );
  }
  if (elevation.drift_m >= 15) {
    notes.push(
      `Start and finish are the same place, but the recorded heights differ by ${height(elevation.drift_m, units)}. Ascent and descent are off by up to that much.`,
    );
  }
  if (!notes.length) return null;
  return (
    <ul className="notices">
      {notes.map((note) => (
        <li key={note}>
          <Info /> {note}
        </li>
      ))}
    </ul>
  );
}
