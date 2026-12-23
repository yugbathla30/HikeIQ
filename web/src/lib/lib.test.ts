import { describe, expect, it } from 'vitest';
import trail from '../../../hikeiq/trail_data/sorapis.json';
import { sunTimes, tomorrowIn, zoneOffset } from './daylight';
import { fileName, toCsv, toGpx } from './exporters';
import { clock, distance, duration, height, signTime } from './format';
import { bandOf } from './grade';
import { energy, makePlan, parseClock, recordedFactor, water } from './plan';
import { nearest, thin, ticks } from './scale';
import type { Analysis } from './types';

const route = trail as unknown as Analysis;
const local = (date: string, lat: number, lon: number, zone: string) => {
  const sun = sunTimes(date, lat, lon);
  if (sun.polar) throw new Error('polar');
  const offset = zoneOffset(date, zone);
  return [sun.rise + offset, sun.set + offset];
};

describe('daylight', () => {
  it('matches the forecast service for Cortina', () => {
    // Open-Meteo, 22 Dec 2026, 46.55 N 12.21 E: 07:52 and 16:26.
    const [rise, set] = local('2026-12-22', 46.548, 12.213, 'Europe/Rome');
    expect(Math.abs(rise - (7 * 60 + 52))).toBeLessThan(5);
    expect(Math.abs(set - (16 * 60 + 26))).toBeLessThan(5);
  });
  it('knows midnight sun and polar night', () => {
    expect(sunTimes('2026-06-21', 69.6, 18.9).polar).toBe('day');
    expect(sunTimes('2026-12-21', 69.6, 18.9).polar).toBe('night');
  });
  it('handles zones and summer time', () => {
    expect(zoneOffset('2026-07-01', 'Europe/Rome')).toBe(120);
    expect(zoneOffset('2026-01-01', 'Asia/Kolkata')).toBe(330);
    expect(tomorrowIn('Asia/Kolkata', new Date('2026-12-22T20:00:00Z'))).toBe('2026-12-24');
  });
});

describe('plan', () => {
  it('adds breaks to every arrival', () => {
    const plan = makePlan(route, { pace: 'sign', breaks: 10 });
    expect(plan.walking).toBeCloseTo(route.summary.minutes);
    expect(plan.arrival(route.points.min.length - 1)).toBeCloseTo(plan.total, 0);
    expect(makePlan(route, { pace: 'brisk', breaks: 0 }).total).toBeCloseTo(route.summary.minutes * 0.8);
  });
  it('estimates believable energy', () => {
    const light = energy(route.points, 1, 70, 6);
    // 2 h 24 min of hiking at 5 to 7 kcal per kilogram and hour.
    expect(light).toBeGreaterThan(700);
    expect(light).toBeLessThan(1300);
    expect(energy(route.points, 1, 70, 16)).toBeGreaterThan(light);
  });
  it('has no recorded pace for a planned course', () => expect(recordedFactor(route)).toBeNull());
  it('rounds water up to half litres', () => {
    expect(water(144)).toBe(1.5);
    expect(water(20)).toBe(0.5);
  });
  it('reads clock times', () => {
    expect(parseClock('07:35')).toBe(455);
    expect(parseClock('')).toBe(480);
  });
});

describe('format', () => {
  const plain = (text: string) => text.replaceAll('\u00a0', ' ');
  it('writes durations and clocks', () => {
    expect(plain(duration(125))).toBe('2 h 5 min');
    expect(plain(duration(60))).toBe('1 h');
    expect(plain(signTime(143.8))).toBe('2 h 25 min');
    expect(clock(1450)).toBe('00:10, next day');
  });
  it('switches units', () => {
    expect(plain(distance(7674, 'metric'))).toBe('7.7 km');
    expect(plain(distance(7674, 'imperial'))).toBe('4.8 mi');
    expect(plain(height(1942, 'imperial'))).toBe('6,371 ft');
  });
});

describe('scale', () => {
  it('makes round ticks inside the range', () => expect(ticks(1725, 1942, 4)).toEqual([1800, 1900]));
  it('finds the nearest sample', () => {
    expect(nearest([0, 10, 20], 14)).toBe(1);
    expect(nearest([0, 10, 20], 99)).toBe(2);
  });
  it('keeps both ends when thinning', () => {
    const picked = thin(3, 1000, 50);
    expect(picked[0]).toBe(3);
    expect(picked.at(-1)).toBe(1000);
    expect(picked.length).toBeLessThan(54);
  });
  it('sorts slopes into bands', () => expect([0, -7, 12, 25, -55].map(bandOf)).toEqual([0, 1, 2, 3, 4]));
});

describe('export', () => {
  it('writes GPX that escapes names and keeps gaps', () => {
    const gpx = toGpx({ ...route, name: 'A & <B>', breaks: [100] });
    expect(gpx).toContain('<name>A &#38; &#60;B&#62;</name>');
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<trkpt /g)).toHaveLength(route.points.d.length);
    expect(gpx).toContain('Climb 1 starts');
  });
  it('writes one CSV row per sample', () => {
    expect(toCsv(route).trim().split('\r\n')).toHaveLength(route.points.d.length + 1);
  });
  it('makes safe file names', () => {
    expect(fileName({ ...route, name: 'Trôs Marets / day 1' }, 'gpx')).toBe('tros-marets-day-1.gpx');
    expect(fileName({ ...route, name: '///' }, 'csv')).toBe('route.csv');
  });
});
