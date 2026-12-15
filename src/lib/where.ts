import { lowerBound } from './atlas';
import type { City, Gazetteer } from './cities';
import type { Geo } from './insights';
import type { LocationHistory, Trip } from './types';

/*
 * Narrowing to a place: a country, or one town or city in it. The history is
 * cut down to what happened there, and everything else (the map, the
 * figures, the timeline, the downloads) works on that smaller history:
 *
 *   stays     whose town is the place (or in the country)
 *   journeys  that start or end there
 *   positions recorded during those stays
 */

export interface Where {
  /** ISO 3166 two-letter code. */
  country: string;
  city?: City;
}

const inside = (c: City | null, w: Where) => !!c && c.country === w.country && (!w.city || c.index === w.city.index);

/** The town at each end of each journey, worked out once per history. */
export function tripTowns(trips: Trip[], gaz: Gazetteer): [City | null, City | null][] {
  return trips.map((j) => [gaz.nearest(j.from, 60), gaz.nearest(j.to, 60)]);
}

export function narrow(h: LocationHistory, geo: Geo, towns: (City | null)[], ends: [City | null, City | null][], w: Where): { history: LocationHistory; geo: Geo } {
  const keep: number[] = [];
  h.visits.forEach((_, i) => {
    if (inside(towns[geo.places.placeOf[i]], w)) keep.push(i);
  });

  // Positions during the kept stays. Both lists are sorted by time, so each stay is one slice.
  const { t, lat, lon } = h.points;
  const spans: [number, number][] = [];
  let total = 0;
  let floor = 0;
  for (const i of keep) {
    const v = h.visits[i];
    const a = Math.max(floor, lowerBound(t, v.start));
    const b = lowerBound(t, v.end + 1);
    if (b > a) {
      spans.push([a, b]);
      total += b - a;
      floor = b; // stays can touch; never count a position twice
    }
  }
  const pt = new Float64Array(total);
  const plat = new Float32Array(total);
  const plon = new Float32Array(total);
  let k = 0;
  for (const [a, b] of spans) {
    pt.set(t.subarray(a, b), k);
    plat.set(lat.subarray(a, b), k);
    plon.set(lon.subarray(a, b), k);
    k += b - a;
  }

  return {
    history: {
      ...h,
      points: { t: pt, lat: plat, lon: plon },
      visits: keep.map((i) => h.visits[i]),
      trips: h.trips.filter((_, j) => inside(ends[j][0], w) || inside(ends[j][1], w)),
    },
    geo: { places: { places: geo.places.places, placeOf: Int32Array.from(keep, (i) => geo.places.placeOf[i]) }, homes: geo.homes },
  };
}
