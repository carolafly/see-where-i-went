import { haversine } from './geo';
import type { LatLon } from './types';

/*
 * Names for places without asking a server: the town or city of 10,000
 * people or more that a place belongs to, from GeoNames (CC BY 4.0), shipped
 * with the site. City districts are left out of the list, and a big city
 * reaches further than a small town, so a place on the edge of Berlin is
 * Berlin rather than the village next to it. Countries come from the town's
 * country code, named by the browser.
 */

export interface City extends LatLon {
  index: number;
  name: string;
  /** ISO 3166 two-letter code. */
  country: string;
  /** Population in thousands. */
  pop: number;
}

export interface Gazetteer {
  cities: City[];
  /** The town a place belongs to, within maxKm, or null. */
  nearest(p: LatLon, maxKm?: number): City | null;
}

interface CityFile {
  names: string[];
  countries: string[];
  lat: number[];
  lon: number[];
  pop: number[];
}

let cached: Promise<Gazetteer> | null = null;

export function loadGazetteer(): Promise<Gazetteer> {
  cached ??= import('../data/cities.json').then((mod) => gazetteer((mod.default ?? mod) as unknown as CityFile));
  return cached;
}

/** How far a town reaches: 5 km at least, about 22 km for a city of three million. */
export const reachOf = (popThousands: number) => Math.max(5_000, 12 * Math.sqrt(popThousands * 1000));

const cellKey = (lat: number, lon: number) => Math.floor(lat + 90) * 400 + Math.floor(lon + 180);

export function gazetteer(f: CityFile): Gazetteer {
  const cities: City[] = f.names.map((name, index) => ({ index, name, country: f.countries[index], lat: f.lat[index] / 100, lon: f.lon[index] / 100, pop: f.pop[index] }));
  // One-degree cells; searching the 5 x 5 around a point covers well over 100 km.
  const grid = new Map<number, City[]>();
  for (const c of cities) {
    const k = cellKey(c.lat, c.lon);
    const list = grid.get(k);
    if (list) list.push(c);
    else grid.set(k, [c]);
  }
  return {
    cities,
    nearest(p, maxKm = 60) {
      // The town whose reach the place is furthest inside wins.
      let best: City | null = null;
      let bestScore = Infinity;
      const max = maxKm * 1000;
      const reach = Math.min(6, Math.ceil(maxKm / 100) + 1);
      const cy = Math.floor(p.lat + 90);
      const cx = Math.floor(p.lon + 180);
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          for (const c of grid.get((cy + dy) * 400 + ((cx + dx + 360) % 360)) ?? []) {
            const d = haversine(p, c);
            if (d > max) continue;
            const score = d / reachOf(c.pop);
            if (score < bestScore) {
              bestScore = score;
              best = c;
            }
          }
        }
      }
      return best;
    },
  };
}

const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

export function countryName(code: string): string {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}
