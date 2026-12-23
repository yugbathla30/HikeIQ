/** The answer of the analysis service. See hikeiq/analysis.py. */
export interface Analysis {
  name: string;
  kind: 'track' | 'route' | 'drawn';
  slug?: string;
  place?: string;
  elevation: { source: 'file' | 'model'; recorded: boolean; drift_m: number };
  summary: Summary;
  effort: Effort;
  climbs: Climb[];
  steepness: Band[];
  recording: { started: string; total_minutes: number; moving_minutes: number } | null;
  waypoints: { name: string; lat: number; lon: number; at: number }[];
  /** First sample after each gap in the recording. */
  breaks: number[];
  /** One entry per sample, evenly spaced along the route. */
  points: Points;
}

export interface Points {
  d: number[];
  lat: number[];
  lon: number[];
  ele: number[];
  grade: number[];
  /** Metres climbed, metres descended and base walking minutes since the start. */
  up: number[];
  down: number[];
  min: number[];
}

export type Shape = 'loop' | 'there-and-back' | 'one-way';

export interface Summary {
  distance_m: number;
  ascent_m: number;
  descent_m: number;
  highest_m: number;
  lowest_m: number;
  highest_at: number;
  lowest_at: number;
  minutes: number;
  shape: Shape;
  steepest_up: { grade: number; at: number };
  steepest_down: { grade: number; at: number };
  gap_m: number;
}

export interface Effort {
  rating: number;
  label: 'Easy' | 'Moderate' | 'Demanding' | 'Strenuous' | 'Very strenuous';
}

export interface Climb {
  from: number;
  to: number;
  gain_m: number;
  length_m: number;
  grade: number;
  steepest: number;
  minutes: number;
}

export interface Band {
  from: number;
  to: number | null;
  up_m: number;
  down_m: number;
}

export interface TrailEntry {
  slug: string;
  name: string;
  place: string;
  summary: Summary;
  effort: Effort;
  outline: number[];
}
