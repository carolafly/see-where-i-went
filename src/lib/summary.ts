import type { LocationHistory, Summary } from './types';

/** Counts, the overall date range, the years covered and the bounding box. */
export function summarise(h: LocationHistory): Summary {
  let start = Infinity;
  let end = -Infinity;
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  const years = new Set<number>();

  const take = (t0: number, t1: number, lat: number, lon: number) => {
    if (t0 < start) start = t0;
    if (t1 > end) end = t1;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  };

  const { t, lat, lon } = h.points;
  for (let i = 0; i < t.length; i++) {
    take(t[i], t[i], lat[i], lon[i]);
    years.add(new Date(t[i]).getUTCFullYear());
  }
  for (const v of h.visits) {
    take(v.start, v.end, v.lat, v.lon);
    years.add(new Date(v.start).getUTCFullYear());
  }
  for (const trip of h.trips) {
    take(trip.start, trip.end, trip.from.lat, trip.from.lon);
    take(trip.start, trip.end, trip.to.lat, trip.to.lon);
    years.add(new Date(trip.start).getUTCFullYear());
  }

  const any = Number.isFinite(start);
  return {
    points: t.length,
    visits: h.visits.length,
    trips: h.trips.length,
    formats: h.formats,
    range: any ? { start, end } : null,
    years: [...years].sort((a, b) => a - b),
    bounds: any ? { south, west, north, east } : null,
  };
}
