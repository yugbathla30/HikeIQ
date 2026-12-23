import type { Shape } from './types';
import type { Units } from './settings';

const MILE = 1609.344;
const FOOT = 0.3048;
/** Keeps a number and its unit on one line. */
const NB = '\u00a0';

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

export function distance(metres: number, units: Units) {
  if (units === 'imperial') {
    const miles = metres / MILE;
    return miles < 0.1 ? `${whole.format(metres / FOOT)}${NB}ft` : `${miles.toFixed(1)}${NB}mi`;
  }
  return metres < 1000 ? `${whole.format(metres)}${NB}m` : `${(metres / 1000).toFixed(1)}${NB}km`;
}

export function height(metres: number, units: Units) {
  return units === 'imperial' ? `${whole.format(metres / FOOT)}${NB}ft` : `${whole.format(metres)}${NB}m`;
}

export function percent(value: number) {
  return `${Math.round(value)}${NB}%`;
}

export function duration(minutes: number) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}${NB}min`;
  return rest ? `${hours}${NB}h${NB}${rest}${NB}min` : `${hours}${NB}h`;
}

/** Walking times are rounded to 5 minutes, as on a signpost: the estimate is no finer than that. */
export function signTime(minutes: number) {
  return duration(minutes < 20 ? minutes : Math.round(minutes / 5) * 5);
}

/** Minutes after midnight as a clock time. Past midnight it says so. */
export function clock(minutes: number) {
  const total = Math.round(minutes);
  const day = Math.floor(total / 1440);
  const inDay = ((total % 1440) + 1440) % 1440;
  const text = `${String(Math.floor(inDay / 60)).padStart(2, '0')}:${String(inDay % 60).padStart(2, '0')}`;
  return day > 0 ? `${text}, next day` : text;
}

export const shapeName: Record<Shape, string> = {
  loop: 'Loop',
  'there-and-back': 'There and back',
  'one-way': 'One way',
};
