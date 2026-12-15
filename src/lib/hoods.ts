import { worldX, worldY } from './map/mercator';

/*
 * Names of parts of towns, such as Alfama or Kreuzberg, from GeoNames
 * (CC BY 4.0), built by scripts/build-map.mjs and shipped with the site.
 */

interface HoodFile {
  names: string[];
  lat: number[];
  lon: number[];
}

export interface Hoods {
  names: string[];
  lat: Float64Array;
  lon: Float64Array;
  /** World coordinates (0 to 1). */
  x: Float64Array;
  y: Float64Array;
  /** Indexes by grid cell, each cell in order of importance. */
  cells: Map<number, number[]>;
}

/** Cells 1/1024 of the world across: about 40 km at the equator, fewer at the poles. */
const GRID = 1024;
const cellKey = (cx: number, cy: number) => cy * GRID + cx;

export function hoodsFrom(file: HoodFile): Hoods {
  const n = file.names.length;
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const cells = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    lat[i] = file.lat[i] / 1e4;
    lon[i] = file.lon[i] / 1e4;
    x[i] = worldX(lon[i]);
    y[i] = worldY(lat[i]);
    const k = cellKey(Math.floor(x[i] * GRID), Math.floor(y[i] * GRID));
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(i);
  }
  return { names: file.names, lat, lon, x, y, cells };
}

let cached: Promise<Hoods> | null = null;

export function loadHoods(): Promise<Hoods> {
  cached ??= import('../data/neighbourhoods.json').then((mod) => hoodsFrom((mod.default ?? mod) as unknown as HoodFile));
  return cached;
}

/** Every name inside a world-coordinate box, the more important first within each cell. */
export function hoodsIn(h: Hoods, x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  const cx0 = Math.max(0, Math.floor(x0 * GRID));
  const cx1 = Math.min(GRID - 1, Math.floor(x1 * GRID));
  const cy0 = Math.max(0, Math.floor(y0 * GRID));
  const cy1 = Math.min(GRID - 1, Math.floor(y1 * GRID));
  if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 400) return out; // zoomed too far out to label
  for (let cy = cy0; cy <= cy1; cy++)
    for (let cx = cx0; cx <= cx1; cx++)
      for (const i of h.cells.get(cellKey(cx, cy)) ?? []) if (h.x[i] >= x0 && h.x[i] <= x1 && h.y[i] >= y0 && h.y[i] <= y1) out.push(i);
  return out;
}

/** The nearest name within `maxKm` of a point, or null. */
export function nearestHood(h: Hoods, lat: number, lon: number, maxKm = 1.5): string | null {
  const x = worldX(lon);
  const y = worldY(lat);
  const k = Math.cos((lat * Math.PI) / 180);
  let best: string | null = null;
  let bestKm = maxKm;
  const cx = Math.floor(x * GRID);
  const cy = Math.floor(y * GRID);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      for (const i of h.cells.get(cellKey(cx + dx, cy + dy)) ?? []) {
        const km = Math.hypot(h.lat[i] - lat, (h.lon[i] - lon) * k) * 111.2;
        if (km < bestKm) {
          bestKm = km;
          best = h.names[i];
        }
      }
  return best;
}
