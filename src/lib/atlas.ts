import type { LocationHistory, Trip, Visit } from './types';
import { latOf, lonOf, worldX, worldY, type Bounds } from './map/mercator';

/*
 * The loaded history, made ready for drawing: every position projected once
 * to world coordinates, and quick ways to take the part inside a time range.
 */

export interface Range {
  start: number;
  end: number;
}

export interface AtlasData {
  /** Positions, sorted by time, projected to world coordinates. */
  t: Float64Array;
  px: Float32Array;
  py: Float32Array;
  visits: Visit[];
  /** Stays projected, in the same order as visits. */
  vx: Float64Array;
  vy: Float64Array;
  trips: Trip[];
  /** Journeys projected: from (ax, ay) to (bx, by). */
  ax: Float64Array;
  ay: Float64Array;
  bx: Float64Array;
  by: Float64Array;
  full: Range;
}

export function prepare(h: LocationHistory, full: Range): AtlasData {
  const { t, lat, lon } = h.points;
  const px = new Float32Array(t.length);
  const py = new Float32Array(t.length);
  for (let i = 0; i < t.length; i++) {
    px[i] = worldX(lon[i]);
    py[i] = worldY(lat[i]);
  }
  const vx = Float64Array.from(h.visits, (v) => worldX(v.lon));
  const vy = Float64Array.from(h.visits, (v) => worldY(v.lat));
  const ax = Float64Array.from(h.trips, (j) => worldX(j.from.lon));
  const ay = Float64Array.from(h.trips, (j) => worldY(j.from.lat));
  const bx = Float64Array.from(h.trips, (j) => worldX(j.to.lon));
  const by = Float64Array.from(h.trips, (j) => worldY(j.to.lat));
  return { t, px, py, visits: h.visits, vx, vy, trips: h.trips, ax, ay, bx, by, full };
}

/** First index whose time is at least `time`, in a sorted array. */
export function lowerBound(sorted: Float64Array, time: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The slice of positions inside the range, as [from, to). */
export function pointSpan(d: AtlasData, r: Range): [number, number] {
  return [lowerBound(d.t, r.start), lowerBound(d.t, r.end + 1)];
}

export const overlaps = (a: { start: number; end: number }, r: Range) => a.start <= r.end && a.end >= r.start;

// ---- The timeline's bars -----------------------------------------------------------

export type BinUnit = 'day' | 'week' | 'month';

export interface Bins {
  unit: BinUnit;
  /** Start time of each bar, plus one past the end, so bar i covers edges[i] to edges[i + 1]. */
  edges: number[];
  counts: Uint32Array;
}

const DAY = 86_400_000;

function startOf(unit: BinUnit, time: number): number {
  const d = new Date(time);
  if (unit === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (unit === 'day') return day;
  // Weeks start on Monday.
  return day - ((d.getUTCDay() + 6) % 7) * DAY;
}

function next(unit: BinUnit, edge: number): number {
  if (unit === 'day') return edge + DAY;
  if (unit === 'week') return edge + 7 * DAY;
  const d = new Date(edge);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Day bars for a few months, week bars up to three years, month bars beyond. */
export function unitFor(r: Range): BinUnit {
  const days = (r.end - r.start) / DAY;
  return days <= 120 ? 'day' : days <= 3 * 366 ? 'week' : 'month';
}

/** Counts positions and stays per bar across the whole history. */
export function binHistory(d: AtlasData): Bins {
  const unit = unitFor(d.full);
  const edges: number[] = [];
  for (let e = startOf(unit, d.full.start); e <= d.full.end; e = next(unit, e)) edges.push(e);
  edges.push(next(unit, edges[edges.length - 1]));
  const counts = new Uint32Array(edges.length - 1);
  const bump = (time: number) => {
    // Binary search for the bar.
    let lo = 0;
    let hi = edges.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (edges[mid] <= time) lo = mid;
      else hi = mid;
    }
    counts[lo]++;
  };
  for (let i = 0; i < d.t.length; i++) bump(d.t[i]);
  for (const v of d.visits) bump(v.start);
  return { unit, edges, counts };
}

export function yearRange(year: number): Range {
  return { start: Date.UTC(year, 0, 1), end: Date.UTC(year + 1, 0, 1) - 1 };
}

/** Counts for the side panel. */
export function countIn(d: AtlasData, r: Range) {
  const [a, b] = pointSpan(d, r);
  let stays = 0;
  let journeys = 0;
  let metres = 0;
  const days = new Set<number>();
  for (const v of d.visits) {
    if (!overlaps(v, r)) continue;
    stays++;
    for (let t = Math.max(v.start, r.start); t <= Math.min(v.end, r.end); t += DAY) days.add(Math.floor(t / DAY));
  }
  for (const j of d.trips) {
    if (!overlaps(j, r)) continue;
    journeys++;
    metres += j.meters ?? 0;
  }
  for (let i = a; i < b; i++) days.add(Math.floor(d.t[i] / DAY));
  return { points: b - a, stays, journeys, metres, days: days.size };
}

/** The area the stays in a range cover, or the positions when there are no stays. */
export function boundsOf(d: AtlasData, r: Range): Bounds | null {
  let south = 90, north = -90, west = 180, east = -180;
  const take = (lat: number, lon: number) => {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  };
  for (const v of d.visits) if (overlaps(v, r)) take(v.lat, v.lon);
  if (south > north) {
    const [a, b] = pointSpan(d, r);
    for (let i = a; i < b; i++) take(latOf(d.py[i]), lonOf(d.px[i]));
  }
  return south > north ? null : { south, west, north, east };
}
