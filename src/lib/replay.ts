import { lowerBound, type AtlasData } from './atlas';
import { latOf, lonOf } from './map/mercator';

/*
 * Replay walks through time. Positions and stays are merged into one track,
 * sorted by time, so the replay knows where you were at any moment: between
 * two fixes close in time it moves smoothly; across a long silence it waits
 * where you were last seen.
 */

export interface Track {
  t: Float64Array;
  x: Float64Array;
  y: Float64Array;
}

/** Gaps longer than this are silences, not journeys. */
export const MAX_GAP_MS = 6 * 3_600_000;

export function buildTrack(d: AtlasData): Track {
  const n = d.t.length;
  const m = d.visits.length;
  const order = new Uint32Array(n + 2 * m);
  const t = new Float64Array(n + 2 * m);
  const x = new Float64Array(n + 2 * m);
  const y = new Float64Array(n + 2 * m);
  for (let i = 0; i < n; i++) [t[i], x[i], y[i]] = [d.t[i], d.px[i], d.py[i]];
  // Each stay adds its arrival and departure, both at the stay's place.
  for (let k = 0; k < m; k++) {
    const v = d.visits[k];
    [t[n + 2 * k], x[n + 2 * k], y[n + 2 * k]] = [v.start, d.vx[k], d.vy[k]];
    [t[n + 2 * k + 1], x[n + 2 * k + 1], y[n + 2 * k + 1]] = [v.end, d.vx[k], d.vy[k]];
  }
  for (let i = 0; i < order.length; i++) order[i] = i;
  order.sort((a, b) => t[a] - t[b]);
  return { t: Float64Array.from(order, (i) => t[i]), x: Float64Array.from(order, (i) => x[i]), y: Float64Array.from(order, (i) => y[i]) };
}

/** Where you were at a moment, in world coordinates, or null before the track starts. */
export function positionAt(track: Track, time: number): { x: number; y: number } | null {
  const n = track.t.length;
  if (!n || time < track.t[0]) return null;
  const b = lowerBound(track.t, time);
  if (b >= n) return { x: track.x[n - 1], y: track.y[n - 1] };
  if (track.t[b] === time || b === 0) return { x: track.x[b], y: track.y[b] };
  const a = b - 1;
  const gap = track.t[b] - track.t[a];
  if (gap > MAX_GAP_MS) return { x: track.x[a], y: track.y[a] };
  const f = (time - track.t[a]) / gap;
  return { x: track.x[a] + (track.x[b] - track.x[a]) * f, y: track.y[a] + (track.y[b] - track.y[a]) * f };
}

export const toLatLon = (p: { x: number; y: number }) => ({ lat: latOf(p.y), lon: lonOf(p.x) });

const MODES: [RegExp, string][] = [
  [/fly|plane|air/i, 'Flying'],
  [/train|rail|tram|subway|metro/i, 'On a train'],
  [/bus/i, 'On a bus'],
  [/ferry|boat/i, 'On a boat'],
  [/cycl|bik/i, 'Cycling'],
  [/walk|foot|hik/i, 'Walking'],
  [/run/i, 'Running'],
  [/vehicle|car|driv|taxi|motor/i, 'Driving'],
];

/** "Driving", "Walking", or "Moving" when Google didn't say. */
export function movingWord(mode?: string): string {
  if (mode) for (const [re, word] of MODES) if (re.test(mode)) return word;
  return 'Moving';
}

/** The stay or journey covering a moment, by index, if any. */
export function whatAt(d: AtlasData, time: number): { visit?: number; trip?: number } {
  // Visits and trips are sorted by start and don't overlap, so the last one starting before `time` is the candidate.
  const find = <T extends { start: number; end: number }>(list: T[]) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].start <= time) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    return i >= 0 && list[i].end >= time ? i : undefined;
  };
  return { visit: find(d.visits), trip: find(d.trips) };
}
