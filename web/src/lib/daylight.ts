const RAD = Math.PI / 180;

/**
 * Sunrise and sunset in minutes after midnight UTC, by the NOAA solar equations. Good to a minute or
 * two for a flat horizon; a mountain to the west takes the sun earlier.
 */
export function sunTimes(date: string, lat: number, lon: number) {
  const [year, month, day] = date.split('-').map(Number);
  const start = Date.UTC(year, 0, 0);
  const dayOfYear = (Date.UTC(year, month - 1, day) - start) / 86_400_000;

  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (12 - lon / 15 - 12) / 24);
  const equation =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const tilt =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);

  const cosine =
    (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(tilt)) / (Math.cos(lat * RAD) * Math.cos(tilt));
  if (cosine > 1) return { polar: 'night' as const };
  if (cosine < -1) return { polar: 'day' as const };
  const half = Math.acos(cosine) / RAD;
  return { polar: null, rise: 720 - 4 * (lon + half) - equation, set: 720 - 4 * (lon - half) - equation };
}

/** Minutes to add to UTC in a time zone, on a date, around midday. */
export function zoneOffset(date: string, zone: string) {
  const noon = new Date(`${date}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(noon);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
  return (local - noon.getTime()) / 60_000;
}

/** Tomorrow's date where the route is, as YYYY-MM-DD. */
export function tomorrowIn(zone: string, now = new Date()) {
  const next = new Date(now.getTime() + 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' }).format(next);
}
