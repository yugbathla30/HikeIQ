import type { Band } from './types';

/** Steepness colours, light to dark. Checked as one ordered ramp on white. */
export const GRADE_COLOURS = ['#d1ab80', '#da8632', '#bf5624', '#8f3018', '#521b0f'];
/** Lower edge of each band after the first, in percent. Same as GRADE_EDGES in analysis.py. */
export const GRADE_EDGES = [5, 10, 20, 30];

export const bandOf = (grade: number) => GRADE_EDGES.filter((edge) => Math.abs(grade) >= edge).length;

export function bandLabel(band: Pick<Band, 'from' | 'to'>) {
  if (band.to === null) return `Over ${band.from}\u00a0%`;
  return band.from === 0 ? `Under ${band.to}\u00a0%` : `${band.from} to ${band.to}\u00a0%`;
}

export const BANDS = [0, ...GRADE_EDGES].map((from, i) => ({ from, to: GRADE_EDGES[i] ?? null }));
