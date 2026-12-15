import { haversine } from '../geo';
import type { LocationHistory, PointColumns, Trip, Visit } from '../types';

/*
 * Records.json has only raw positions: no "you stayed here" and no "you went
 * from here to there". The map's contours and journeys need both, so when a
 * file has none we work them out: a stay is a run of positions that keep
 * within a small radius for a while, and a journey is the move between two
 * stays in different places.
 */

const STAY_RADIUS_M = 150;
const STAY_MIN_MS = 15 * 60_000;
/** A longer silence than this ends a stay: we can't tell where the person was. */
const MAX_GAP_MS = 3 * 3_600_000;
const MERGE_GAP_MS = 60 * 60_000;
const MIN_TRIP_M = 300;

/** Fills in visits and trips that the file did not have. Returns the same object. */
export function completeHistory(h: LocationHistory): LocationHistory {
  if (!h.visits.length && h.points.t.length) h.visits = detectStays(h.points);
  if (!h.trips.length && h.visits.length > 1) h.trips = tripsBetween(h.visits);
  return h;
}

/** Up to this many stray positions in a row (a Wi-Fi or cell fix far off) don't end a stay... */
const MAX_STRAYS = 3;
/** ...as long as the positions come back within this long. */
const STRAY_MS = 10 * 60_000;

export function detectStays({ t, lat, lon }: PointColumns): Visit[] {
  const n = t.length;
  const out: Visit[] = [];
  const R2 = STAY_RADIUS_M * STAY_RADIUS_M;
  let i = 0;
  while (i < n) {
    // Metres per degree, worked out once per stay; good enough inside 150 m.
    const cosLat = Math.cos((lat[i] * Math.PI) / 180);
    let sumLat = lat[i];
    let sumLon = lon[i];
    let count = 1;
    let last = i; // the last position that counted towards the stay
    // Distance to the middle of the stay so far, not to its first position, so one early stray can't skew it.
    const near = (k: number) => {
      const dy = (lat[k] - sumLat / count) * 111_320;
      const dx = (lon[k] - sumLon / count) * 111_320 * cosLat;
      return dx * dx + dy * dy <= R2;
    };
    let j = i + 1;
    while (j < n && t[j] - t[last] <= MAX_GAP_MS) {
      if (!near(j)) {
        // Look past a few strays: if the positions come back soon, skip them.
        let k = j + 1;
        while (k < n && k - j <= MAX_STRAYS && t[k] - t[last] <= STRAY_MS && !near(k)) k++;
        if (k >= n || k - j > MAX_STRAYS || t[k] - t[last] > STRAY_MS || !near(k)) break;
        j = k;
      }
      sumLat += lat[j];
      sumLon += lon[j];
      count++;
      last = j;
      j++;
    }
    if (t[last] - t[i] >= STAY_MIN_MS) {
      const stay: Visit = { lat: sumLat / count, lon: sumLon / count, start: t[i], end: t[last], derived: true };
      const prev = out[out.length - 1];
      if (prev && stay.start - prev.end <= MERGE_GAP_MS && haversine(prev, stay) <= STAY_RADIUS_M) {
        prev.end = stay.end;
      } else {
        out.push(stay);
      }
      i = last + 1;
    } else {
      i++;
    }
  }
  return out;
}

export function tripsBetween(visits: Visit[]): Trip[] {
  const out: Trip[] = [];
  for (let k = 1; k < visits.length; k++) {
    const a = visits[k - 1];
    const b = visits[k];
    const meters = haversine(a, b);
    if (meters < MIN_TRIP_M) continue;
    out.push({ start: a.end, end: b.start, from: { lat: a.lat, lon: a.lon }, to: { lat: b.lat, lon: b.lon }, meters: Math.round(meters) });
  }
  return out;
}
