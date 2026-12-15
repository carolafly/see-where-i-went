import { describe, expect, it } from 'vitest';
import { binHistory, countIn, lowerBound, pointSpan, prepare, yearRange } from './atlas';
import { formatRange } from './format';
import { clampView, fitBounds, latOf, lonOf, metresPerPixel, toScreen, toWorld, worldX, worldY, zoomAround } from './map/mercator';
import type { LocationHistory } from './types';

describe('Web Mercator', () => {
  it('projects and inverts', () => {
    for (const [lat, lon] of [[38.72, -9.14], [-33.9, 151.2], [0, 0], [64.1, -21.9]]) {
      expect(latOf(worldY(lat))).toBeCloseTo(lat, 9);
      expect(lonOf(worldX(lon))).toBeCloseTo(lon, 9);
    }
    expect(worldY(90)).toBeCloseTo(0, 6); // clamped at the top of the world
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const size = { width: 800, height: 600 };
    const v = { x: 0.47, y: 0.38, z: 6 };
    const before = toWorld(200, 150, v, size);
    const after = toWorld(200, 150, zoomAround(v, 1.5, 200, 150, size), size);
    expect(after[0]).toBeCloseTo(before[0], 12);
    expect(after[1]).toBeCloseTo(before[1], 12);
  });

  it('fits bounds inside the screen with padding', () => {
    const size = { width: 1000, height: 600 };
    const b = { south: 37.38, west: -9.14, north: 41.15, east: -3.7 };
    const v = fitBounds(b, size, 50, 12);
    const [x0, y0] = toScreen(worldX(b.west), worldY(b.north), v, size);
    const [x1, y1] = toScreen(worldX(b.east), worldY(b.south), v, size);
    expect(Math.min(x0, y0)).toBeGreaterThanOrEqual(49.9);
    expect(x1).toBeLessThanOrEqual(950.1);
    expect(y1).toBeLessThanOrEqual(550.1);
  });

  it('never zooms out past the world or scrolls off it', () => {
    const v = clampView({ x: -3, y: 9, z: -5 }, { width: 800, height: 600 });
    expect(v.z).toBe(1);
    expect(v.x).toBeGreaterThanOrEqual(0);
    expect(v.y).toBeLessThanOrEqual(1);
  });

  it('works out a scale near 1 metre a pixel at street zoom', () => {
    expect(metresPerPixel({ x: 0.5, y: 0.5, z: 17 })).toBeCloseTo(1.19, 1);
  });
});

describe('time ranges', () => {
  const day = 86_400_000;
  const start = Date.UTC(2023, 5, 1);
  const t = Float64Array.from({ length: 400 }, (_, i) => start + i * day);
  const h: LocationHistory = {
    points: { t, lat: new Float32Array(400).fill(38.7), lon: new Float32Array(400).fill(-9.1) },
    visits: [{ lat: 40.4, lon: -3.7, start: Date.UTC(2024, 0, 10), end: Date.UTC(2024, 0, 12) }],
    trips: [{ start: Date.UTC(2024, 0, 9), end: Date.UTC(2024, 0, 10), from: { lat: 38.7, lon: -9.1 }, to: { lat: 40.4, lon: -3.7 }, meters: 500_000 }],
    formats: ['records'],
  };
  const d = prepare(h, { start: t[0], end: t[399] });

  it('finds slices by binary search', () => {
    expect(lowerBound(t, start - 1)).toBe(0);
    expect(lowerBound(t, start + 10 * day)).toBe(10);
    expect(lowerBound(t, start + 10 * day + 1)).toBe(11);
    expect(pointSpan(d, yearRange(2023))).toEqual([0, 214]);
  });

  it('counts what falls in a year', () => {
    const c = countIn(d, yearRange(2024));
    expect(c.points).toBe(400 - 214);
    expect(c).toMatchObject({ stays: 1, journeys: 1, metres: 500_000 });
  });

  it('bins by week for a year or so, covering every point once', () => {
    const bins = binHistory(d);
    expect(bins.unit).toBe('week');
    expect(new Date(bins.edges[0]).getUTCDay()).toBe(1); // Monday
    expect(bins.counts.reduce((a, b) => a + b, 0)).toBe(401); // 400 points and 1 stay
  });

  it('names ranges plainly', () => {
    expect(formatRange(yearRange(2024))).toBe('2024');
    expect(formatRange({ start: Date.UTC(2024, 2, 3), end: Date.UTC(2024, 7, 14) })).toBe('3 Mar to 14 Aug 2024');
    expect(formatRange({ start: Date.UTC(2023, 2, 3), end: Date.UTC(2024, 7, 14) })).toBe('3 Mar 2023 to 14 Aug 2024');
  });
});

describe('hiding home', () => {
  it('keeps home well inside a shifted circle', async () => {
    const { hideZones, HIDE_RADIUS_M } = await import('./map/privacy');
    const home = { lat: 38.7139, lon: -9.1334 };
    const hx = worldX(home.lon);
    const hy = worldY(home.lat);
    let shifted = 0;
    for (let k = 0; k < 200; k++) {
      const [z] = hideZones([home]);
      const d = Math.hypot(hx - z.x, hy - z.y);
      expect(z.r - d).toBeGreaterThan(z.r * (900 / HIDE_RADIUS_M) * 0.99); // at least ~900 m of cover
      if (d > z.r * 0.05) shifted++;
    }
    expect(shifted).toBeGreaterThan(150); // the centre usually isn't home
  });
});

describe('replay', () => {
  it('follows the track: smooth between close fixes, waiting across silences', async () => {
    const { buildTrack, positionAt, whatAt, movingWord } = await import('./replay');
    const H = 3_600_000;
    const t0 = Date.UTC(2024, 0, 1);
    const h: LocationHistory = {
      points: { t: Float64Array.from([t0, t0 + H, t0 + 20 * H]), lat: Float32Array.from([0, 0, 0]), lon: Float32Array.from([0, 10, 20]) },
      visits: [{ lat: 0, lon: 30, start: t0 + 30 * H, end: t0 + 40 * H }],
      trips: [{ start: t0, end: t0 + H, from: { lat: 0, lon: 0 }, to: { lat: 0, lon: 10 }, mode: 'IN_PASSENGER_VEHICLE' }],
      formats: ['records'],
    };
    const d = prepare(h, { start: t0, end: t0 + 40 * H });
    const track = buildTrack(d);
    expect(track.t.length).toBe(5);
    expect(positionAt(track, t0 - 1)).toBeNull();
    expect(lonOf(positionAt(track, t0 + H / 2)!.x)).toBeCloseTo(5, 4); // halfway along
    expect(lonOf(positionAt(track, t0 + 10 * H)!.x)).toBeCloseTo(10, 4); // a 19-hour silence: waits
    expect(lonOf(positionAt(track, t0 + 35 * H)!.x)).toBeCloseTo(30, 4); // during the stay
    expect(whatAt(d, t0 + H / 2)).toEqual({ visit: undefined, trip: 0 });
    expect(whatAt(d, t0 + 35 * H)).toEqual({ visit: 0, trip: undefined });
    expect(movingWord('IN_PASSENGER_VEHICLE')).toBe('Driving');
    expect(movingWord('in train')).toBe('On a train');
    expect(movingWord()).toBe('Moving');
  });
});

describe('downloads', () => {
  it('writes the selected time as CSV and GeoJSON', async () => {
    const { positionsCsv, staysGeoJson, fileName } = await import('./export');
    const t0 = Date.UTC(2024, 0, 1);
    const D = 86_400_000;
    const h: LocationHistory = {
      points: { t: Float64Array.from([t0, t0 + D, t0 + 2 * D]), lat: Float32Array.from([38.7223, 41.1579, 40.4168]), lon: Float32Array.from([-9.1393, -8.6291, -3.7038]) },
      visits: [
        { lat: 38.7223, lon: -9.1393, start: t0, end: t0 + D / 2, name: 'Home' },
        { lat: 40.4168, lon: -3.7038, start: t0 + 2 * D, end: t0 + 3 * D },
      ],
      trips: [{ start: t0 + D / 2, end: t0 + D, from: { lat: 38.7223, lon: -9.1393 }, to: { lat: 41.1579, lon: -8.6291 }, mode: 'IN_TRAIN', meters: 274000 }],
      formats: ['semantic'],
    };
    const r = { start: t0, end: t0 + D };
    const csv = positionsCsv(h, r).join('');
    expect(csv.trim().split('\n')).toHaveLength(3); // header and two rows: the third position is outside the range
    expect(csv).toContain('2024-01-01T00:00:00.000Z,38.722301,-9.1393');
    const geo = JSON.parse(staysGeoJson(h, r));
    expect(geo.features.map((f: { properties: { kind: string } }) => f.properties.kind)).toEqual(['stay', 'journey']);
    expect(geo.features[0].geometry.coordinates[0]).toBeCloseTo(-9.1393, 4); // longitude first
    expect(geo.features[1].properties).toMatchObject({ mode: 'IN_TRAIN', metres: 274000 });
    expect(fileName(r, 'csv')).toBe('see-where-i-went-2024-01-01-to-2024-01-02.csv');
  });
});
