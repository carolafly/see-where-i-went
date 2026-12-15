import { overlaps, type AtlasData, type Range } from './atlas';
import type { City } from './cities';
import type { Geo } from './insights';
import type { Zone } from './map/layers';
import { nightsOf, nightTime, type Place } from './places';

/*
 * The place under a click: the stay nearest to it, and everything about the
 * place that stay belongs to within the selected time.
 */

export interface Spot {
  place: Place;
  city: City | null;
  stays: number;
  nights: number;
  hours: number;
  first: number;
  last: number;
}

export function spotAt(d: AtlasData, geo: Geo, towns: (City | null)[] | null, r: Range, at: { x: number; y: number; r: number }, zones: Zone[]): Spot | null {
  const inZone = (x: number, y: number) => zones.some((z) => (x - z.x) ** 2 + (y - z.y) ** 2 < z.r * z.r);
  if (inZone(at.x, at.y)) return null; // a hidden home stays hidden
  let best = -1;
  let bestD = at.r * at.r;
  for (let i = 0; i < d.visits.length; i++) {
    if (!overlaps(d.visits[i], r)) continue;
    const dd = (d.vx[i] - at.x) ** 2 + (d.vy[i] - at.y) ** 2;
    if (dd <= bestD && !inZone(d.vx[i], d.vy[i])) {
      bestD = dd;
      best = i;
    }
  }
  if (best < 0) return null;

  const pid = geo.places.placeOf[best];
  const nights = new Set<number>();
  let stays = 0;
  let hours = 0;
  let first = Infinity;
  let last = -Infinity;
  d.visits.forEach((v, i) => {
    if (geo.places.placeOf[i] !== pid || !overlaps(v, r)) return;
    stays++;
    const start = Math.max(v.start, r.start);
    const end = Math.min(v.end, r.end);
    hours += (end - start) / 3_600_000;
    first = Math.min(first, start);
    last = Math.max(last, end);
    const span = nightsOf(v);
    if (span) for (let n = span[0]; n <= span[1]; n++) {
      const t = nightTime(n, v.lon);
      if (t >= r.start && t <= r.end) nights.add(n);
    }
  });
  return { place: geo.places.places[pid], city: towns?.[pid] ?? null, stays, nights: nights.size, hours, first, last };
}

const fixed = (n: number) => n.toFixed(5);

/** Links that open this one point on a map site, and only when clicked. */
export function mapLinks(p: { lat: number; lon: number }) {
  const lat = fixed(p.lat);
  const lon = fixed(p.lon);
  return {
    osm: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,
  };
}
