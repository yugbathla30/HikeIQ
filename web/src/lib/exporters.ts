import type { Analysis } from './types';

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** The route as GPX, with heights, waypoints and a marker at the foot and top of each climb. */
export function toGpx(route: Analysis) {
  const { lat, lon, ele } = route.points;
  const waypoint = (at: number, name: string) =>
    `  <wpt lat="${lat[at]}" lon="${lon[at]}"><ele>${ele[at]}</ele><name>${escape(name)}</name></wpt>`;
  const marks = [
    ...route.waypoints.map((w) => waypoint(w.at, w.name)),
    ...route.climbs.flatMap((c, i) => [
      waypoint(c.from, `Climb ${i + 1} starts, ${c.gain_m} m up`),
      waypoint(c.to, `Climb ${i + 1} ends`),
    ]),
  ];
  const edges = [0, ...route.breaks, lat.length];
  const segments = edges.slice(1).map((end, i) => {
    const rows = [];
    for (let k = edges[i]; k < end; k++) {
      rows.push(`      <trkpt lat="${lat[k]}" lon="${lon[k]}"><ele>${ele[k]}</ele></trkpt>`);
    }
    return `    <trkseg>\n${rows.join('\n')}\n    </trkseg>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="HikeIQ" xmlns="http://www.topografix.com/GPX/1/1">',
    ...marks,
    `  <trk>\n    <name>${escape(route.name)}</name>`,
    ...segments,
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

export function toCsv(route: Analysis) {
  const p = route.points;
  const head = 'distance_m,latitude,longitude,elevation_m,slope_percent,ascent_m,descent_m,walking_minutes';
  const rows = p.d.map((d, i) => [d, p.lat[i], p.lon[i], p.ele[i], p.grade[i], p.up[i], p.down[i], p.min[i]].join(','));
  return [head, ...rows, ''].join('\r\n');
}

export function fileName(route: Analysis, extension: string) {
  const base = route.name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `${base || 'route'}.${extension}`;
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
