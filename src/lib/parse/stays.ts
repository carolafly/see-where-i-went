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

export function detectStays({ t, lat, lon }: PointColumns): Visit[] {
  const n = t.length;
  const out: Visit[] = [];
  // Metres per degree, worked out once per anchor; good enough inside 150 m.
  let i = 0;
  while (i < n) {
    const cosLat = Math.cos((lat[i] * Math.PI) / 180);
    let j = i + 1;
    let sumLat = lat[i];
    let sumLon = lon[i];
    while (j < n && t[j] - t[j - 1] <= MAX_GAP_MS) {
      const dy = (lat[j] - lat[i]) * 111_320;
      const dx = (lon[j] - lon[i]) * 111_320 * cosLat;
      if (dx * dx + dy * dy > STAY_RADIUS_M * STAY_RADIUS_M) break;
      sumLat += lat[j];
      sumLon += lon[j];
      j++;
    }
    if (t[j - 1] - t[i] >= STAY_MIN_MS) {
      const count = j - i;
      const stay: Visit = { lat: sumLat / count, lon: sumLon / count, start: t[i], end: t[j - 1], derived: true };
      const last = out[out.length - 1];
      if (last && stay.start - last.end <= MERGE_GAP_MS && haversine(last, stay) <= STAY_RADIUS_M) {
        last.end = stay.end;
      } else {
        out.push(stay);
      }
      i = j;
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
