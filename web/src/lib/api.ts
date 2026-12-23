import type { Analysis, TrailEntry } from './types';

/** A failure with a sentence that can be shown as it is. */
export class ServiceError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ServiceError('The analysis service did not answer. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    throw new ServiceError(
      typeof body?.error === 'string'
        ? body.error
        : 'The analysis service sent an answer this page cannot read. Try again in a minute.',
    );
  }
  return body as T;
}

export const getTrails = () => call<TrailEntry[]>('/api/trails');

export const getTrail = (slug: string) => call<Analysis>(`/api/trails/${encodeURIComponent(slug)}`);

/** GPX shrinks to about a tenth when zipped. Some hosts refuse uploads over 4.5 MB, so larger files are. */
async function packed(file: File) {
  if (file.size < 1_000_000 || !('CompressionStream' in window)) return file;
  return new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
}

export async function analyseFile(file: File, elevation: 'auto' | 'file' | 'model' = 'auto') {
  const body = new FormData();
  body.append('file', await packed(file), file.name);
  body.append('elevation', elevation);
  return call<Analysis>('/api/analyse', { method: 'POST', body });
}

interface LineRequest {
  name: string;
  points: [number, number][];
  elevations?: number[];
  distances?: number[];
  breaks?: number[];
  settled?: boolean;
}

export const analyseLine = (line: LineRequest) =>
  call<Analysis>('/api/analyse/points', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(line),
  });

/** The same route walked from its end to its start. */
export function reversed(route: Analysis) {
  const { d, lat, lon, ele } = route.points;
  const last = d.length - 1;
  return analyseLine({
    name: `${route.name}, reversed`,
    points: lat.map((_, i) => [lat[last - i], lon[last - i]]),
    elevations: ele.map((_, i) => ele[last - i]),
    distances: d.map((_, i) => d[last] - d[last - i]),
    breaks: route.breaks.map((b) => last + 1 - b),
    settled: true,
  });
}

/** A one-way route with the way back added. */
export function thereAndBack(route: Analysis) {
  const { d, lat, lon, ele } = route.points;
  const last = d.length - 1;
  const index = [...lat.keys(), ...[...lat.keys()].reverse().slice(1)];
  return analyseLine({
    name: `${route.name}, there and back`,
    points: index.map((i) => [lat[i], lon[i]]),
    elevations: index.map((i) => ele[i]),
    distances: index.map((i, k) => (k <= last ? d[i] : 2 * d[last] - d[i])),
    breaks: [...route.breaks, ...route.breaks.map((b) => 2 * last + 1 - b)].sort((a, b) => a - b),
    settled: true,
  });
}
