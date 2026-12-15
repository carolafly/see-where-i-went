import { overlaps, type AtlasData, type Range } from './atlas';
import type { City, Gazetteer } from './cities';
import { haversine } from './geo';
import { groupPlaces, nightsOf, nightTime, type Place, type Places } from './places';
import type { Visit } from './types';

/*
 * What the side panel says about a stretch of time: countries, towns, home,
 * nights away, the farthest place and the longest journey. All of it is
 * worked out here, on the device, from the stays and the bundled town list.
 */

export interface Geo {
  places: Places;
  /** Every place that was home at some point (a person may move). */
  homes: number[];
}

const AWAY_KM = 50;
const HOME_MIN_NIGHTS = 30;

/** Places and homes need no town list, so home can be hidden from the first frame. */
export function buildGeo(visits: Visit[]): Geo {
  const places = groupPlaces(visits);
  return { places, homes: findHomes(visits, places) };
}

/** The nearest town to each place, or null far from any. */
export const nameTowns = (geo: Geo, gaz: Gazetteer): (City | null)[] => geo.places.places.map((p) => gaz.nearest(p, 60));

/**
 * Home is where the nights are: for each year, the place with the most nights
 * (at least 30) was home that year. Google's own "home" label counts too.
 */
export function findHomes(visits: Visit[], { places, placeOf }: Places): number[] {
  const perYear = new Map<number, Map<number, number>>();
  const total = new Map<number, number>();
  visits.forEach((v, i) => {
    const nights = nightsOf(v);
    if (!nights) return;
    const pid = placeOf[i];
    for (let n = nights[0]; n <= nights[1]; n++) {
      const year = new Date(nightTime(n, v.lon)).getUTCFullYear();
      let m = perYear.get(year);
      if (!m) perYear.set(year, (m = new Map()));
      m.set(pid, (m.get(pid) ?? 0) + 1);
      total.set(pid, (total.get(pid) ?? 0) + 1);
    }
  });
  const homes = new Set<number>();
  for (const m of perYear.values()) {
    let best = -1;
    let most = 0;
    for (const [pid, n] of m) if (n > most) [best, most] = [pid, n];
    if (most >= HOME_MIN_NIGHTS) homes.add(best);
  }
  for (const p of places) if (p.semanticType && /home/i.test(p.semanticType) && p.hours >= 24) homes.add(p.id);
  if (!homes.size) {
    let best = -1;
    let most = 2;
    for (const [pid, n] of total) if (n > most) [best, most] = [pid, n];
    if (best >= 0) homes.add(best);
  }
  return [...homes];
}

export interface TopCity {
  city: City;
  nights: number;
  hours: number;
}

export interface Insights {
  /** The home for this stretch of time: the home place with the most nights in it. */
  home: Place | null;
  countries: string[];
  /** Each country with the nights and hours spent in it, most first. */
  byCountry: { code: string; nights: number; hours: number }[];
  cities: number;
  top: TopCity[];
  nightsAway: number;
  farthest: { place: Place; city: City | null; km: number; when: number } | null;
  longest: { from: City | null; to: City | null; km: number; when: number } | null;
}

export function insightsFor(d: AtlasData, geo: Geo, placeCity: (City | null)[], gaz: Gazetteer, r: Range): Insights {
  const { places, placeOf } = geo.places;
  const homeSet = new Set(geo.homes);
  const inRange: number[] = [];
  const homeNights = new Map<number, number>();
  const nightsIn = (v: Visit): number[] => {
    const span = nightsOf(v);
    const out: number[] = [];
    if (span) for (let n = span[0]; n <= span[1]; n++) if (overlaps({ start: nightTime(n, v.lon), end: nightTime(n, v.lon) }, r)) out.push(n);
    return out;
  };

  d.visits.forEach((v, i) => {
    if (!overlaps(v, r)) return;
    inRange.push(i);
    const pid = placeOf[i];
    if (homeSet.has(pid)) homeNights.set(pid, (homeNights.get(pid) ?? 0) + nightsIn(v).length);
  });
  let homeId = geo.homes[0] ?? -1;
  let most = -1;
  for (const [pid, n] of homeNights) if (n > most) [homeId, most] = [pid, n];
  const home = homeId >= 0 ? places[homeId] : null;
  const homePlaces = geo.homes.map((id) => places[id]);
  const fromHomes = (p: { lat: number; lon: number }) => Math.min(...homePlaces.map((h) => haversine(h, p)));

  const countries = new Set<string>();
  const towns = new Map<number, TopCity>();
  const away = new Set<number>();
  let farthest: Insights['farthest'] = null;
  for (const i of inRange) {
    const v = d.visits[i];
    const pid = placeOf[i];
    const city = placeCity[pid];
    const nights = nightsIn(v);
    const hours = (Math.min(v.end, r.end) - Math.max(v.start, r.start)) / 3_600_000;
    if (city) {
      countries.add(city.country);
      const t = towns.get(city.index) ?? { city, nights: 0, hours: 0 };
      t.nights += nights.length;
      t.hours += hours;
      towns.set(city.index, t);
    }
    if (homePlaces.length && !homeSet.has(pid) && fromHomes(places[pid]) > AWAY_KM * 1000) for (const n of nights) away.add(n);
    if (home) {
      const km = haversine(home, places[pid]) / 1000;
      if (!farthest || km > farthest.km) farthest = { place: places[pid], city, km, when: Math.max(v.start, r.start) };
    }
  }

  let longest: Insights['longest'] = null;
  for (const j of d.trips) {
    if (!overlaps(j, r)) continue;
    const km = (j.meters ?? haversine(j.from, j.to)) / 1000;
    if (!longest || km > longest.km) longest = { from: gaz.nearest(j.from, 60), to: gaz.nearest(j.to, 60), km, when: j.start };
  }

  const top = [...towns.values()].sort((a, b) => b.nights - a.nights || b.hours - a.hours);
  const perCountry = new Map<string, { code: string; nights: number; hours: number }>();
  for (const t of top) {
    const c = perCountry.get(t.city.country) ?? { code: t.city.country, nights: 0, hours: 0 };
    c.nights += t.nights;
    c.hours += t.hours;
    perCountry.set(t.city.country, c);
  }
  return {
    home,
    countries: [...countries],
    byCountry: [...perCountry.values()].sort((a, b) => b.nights - a.nights || b.hours - a.hours),
    cities: towns.size,
    top: top.slice(0, 8),
    nightsAway: away.size,
    farthest: farthest && farthest.km >= 1 ? farthest : null,
    longest,
  };
}
