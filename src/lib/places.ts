import type { Visit } from './types';

/*
 * Stays are grouped into places: the same placeId from Google, or, without
 * one, stays within 200 metres of each other. A place also counts the nights
 * spent there, which is how home is found.
 */

export interface Place {
  id: number;
  lat: number;
  lon: number;
  hours: number;
  /** Google's name, when the export had one. */
  name?: string;
  semanticType?: string;
}

export interface Places {
  places: Place[];
  /** The place each visit belongs to, by visit index. */
  placeOf: Int32Array;
}

const RADIUS_M = 200;
const CELL_DEG = 0.002; // about 220 m of latitude

export function groupPlaces(visits: Visit[]): Places {
  const places: Place[] = [];
  const sums: { lat: number; lon: number; w: number }[] = [];
  const byId = new Map<string, number>();
  const grid = new Map<string, number[]>();
  const placeOf = new Int32Array(visits.length);

  const add = (v: Visit, id: number, hours: number) => {
    const s = sums[id];
    s.lat += v.lat * hours;
    s.lon += v.lon * hours;
    s.w += hours;
    const p = places[id];
    p.lat = s.lat / s.w;
    p.lon = s.lon / s.w;
    p.hours += hours;
    if (!p.name && v.name) p.name = v.name;
    if (!p.semanticType && v.semanticType) p.semanticType = v.semanticType;
  };
  const create = (v: Visit) => {
    const id = places.length;
    places.push({ id, lat: v.lat, lon: v.lon, hours: 0 });
    sums.push({ lat: 0, lon: 0, w: 0 });
    return id;
  };

  visits.forEach((v, i) => {
    const hours = Math.max(1 / 60, (v.end - v.start) / 3_600_000);
    let id: number | undefined;
    if (v.placeId) {
      id = byId.get(v.placeId);
      if (id === undefined) byId.set(v.placeId, (id = create(v)));
    } else {
      const cy = Math.floor(v.lat / CELL_DEG);
      const cx = Math.floor(v.lon / CELL_DEG);
      const cos = Math.cos((v.lat * Math.PI) / 180);
      let best = RADIUS_M * RADIUS_M;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const cand of grid.get(`${cy + dy},${cx + dx}`) ?? []) {
            const p = places[cand];
            const my = (p.lat - v.lat) * 111_320;
            const mx = (p.lon - v.lon) * 111_320 * cos;
            const d2 = mx * mx + my * my;
            if (d2 < best) {
              best = d2;
              id = cand;
            }
          }
        }
      }
      if (id === undefined) {
        id = create(v);
        const key = `${cy},${cx}`;
        const list = grid.get(key);
        if (list) list.push(id);
        else grid.set(key, [id]);
      }
    }
    add(v, id, hours);
    placeOf[i] = id;
  });
  return { places, placeOf };
}

const DAY = 86_400_000;
const NIGHT_HOUR = 3 * 3_600_000;

/**
 * The nights a visit covers: it counts a night if the person was there at 3 am
 * local time. Exports don't say the time zone, so it is guessed from the
 * longitude (15 degrees an hour), which is close enough for 3 am.
 * Returns night numbers (days since 1970, local), first and last inclusive.
 */
export function nightsOf(v: { start: number; end: number; lon: number }): [number, number] | null {
  const offset = Math.round(v.lon / 15) * 3_600_000;
  const first = Math.ceil((v.start + offset - NIGHT_HOUR) / DAY);
  const last = Math.floor((v.end + offset - NIGHT_HOUR) / DAY);
  return last >= first ? [first, last] : null;
}

/** The moment (UTC ms) of night n's 3 am at this longitude. */
export function nightTime(n: number, lon: number): number {
  return n * DAY + NIGHT_HOUR - Math.round(lon / 15) * 3_600_000;
}
