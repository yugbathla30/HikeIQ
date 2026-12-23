import type { Pace, Settings } from './settings';
import type { Analysis, Points } from './types';

/** Walking time compared with the signpost time. */
export const PACES: Record<Exclude<Pace, 'recorded'>, { label: string; factor: number }> = {
  relaxed: { label: 'Relaxed', factor: 1.25 },
  sign: { label: 'Signpost', factor: 1 },
  brisk: { label: 'Brisk', factor: 0.8 },
};

/** How the recorded walk compares with the signpost time, or null when the file cannot tell. */
export function recordedFactor(route: Analysis) {
  if (!route.recording) return null;
  const factor = route.recording.moving_minutes / route.summary.minutes;
  return factor >= 0.5 && factor <= 2 ? factor : null;
}

/** The chosen pace, or the signpost pace when this route has no recording to go by. */
export const pickPace = (route: Analysis, pace: Pace): Pace =>
  pace === 'recorded' && recordedFactor(route) === null ? 'sign' : pace;

export function paceFactor(route: Analysis, chosen: Pace) {
  const pace = pickPace(route, chosen);
  return pace === 'recorded' ? recordedFactor(route)! : PACES[pace].factor;
}

export interface Plan {
  /** Walking minutes, rest minutes and both together. */
  walking: number;
  resting: number;
  total: number;
  /** Minutes after setting out, breaks included, at a sample of the route. */
  arrival: (at: number) => number;
}

export function makePlan(route: Analysis, settings: Pick<Settings, 'pace' | 'breaks'>): Plan {
  const factor = paceFactor(route, settings.pace);
  const walking = route.summary.minutes * factor;
  const withRest = 1 + settings.breaks / 60;
  return {
    walking,
    resting: walking * (withRest - 1),
    total: walking * withRest,
    arrival: (at) => route.points.min[at] * factor * withRest,
  };
}

/** Rough ground underfoot costs about a fifth more than a road. */
const TERRAIN = 1.2;

/**
 * Energy in kilocalories, from the load-carriage equation of Pandolf, Givoni and Goldman (1977).
 * It has no term for walking downhill, so descents are counted as level ground.
 */
export function energy(points: Points, factor: number, weight: number, pack: number) {
  const mass = weight + pack;
  const standing = 1.5 * weight + 2 * mass * (pack / weight) ** 2;
  let joules = 0;
  for (let i = 1; i < points.d.length; i++) {
    const metres = points.d[i] - points.d[i - 1];
    const seconds = (points.min[i] - points.min[i - 1]) * 60 * factor;
    if (metres <= 0 || seconds <= 0) continue;
    const speed = metres / seconds;
    const grade = Math.max(0, (points.grade[i] + points.grade[i - 1]) / 2);
    const watts = standing + TERRAIN * mass * (1.5 * speed ** 2 + 0.35 * speed * grade);
    joules += watts * seconds;
  }
  return joules / 4184;
}

/** Litres to carry at half a litre for each hour of walking. */
export const water = (walkingMinutes: number) => Math.max(0.5, Math.ceil((walkingMinutes / 60) * 0.5 * 2) / 2);

export function parseClock(text: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 8 * 60;
}
