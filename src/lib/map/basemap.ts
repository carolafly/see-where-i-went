import type { GeometryCollection, Topology } from 'topojson-specification';
import { feature, merge, mesh } from 'topojson-client';
import type { FeatureCollection, Geometry, MultiLineString, MultiPolygon, Position } from 'geojson';
import { worldX, worldY } from './mercator';
import { loadHoods, type Hoods } from '../hoods';

/*
 * The world map ships with the site: Natural Earth's countries by way of the
 * world-atlas package (1:50m to start and for wide views, 1:10m once you zoom
 * in), and lakes, rivers and built-up areas from the same 1:10m set, built by
 * scripts/build-map.mjs. Nothing is fetched from a tile server, so
 * looking around the map tells nobody where you are looking.
 */

export interface Basemap {
  /** Land, in world coordinates (0 to 1). */
  land: Path2D;
  /** Borders between countries. */
  borders: Path2D;
  /** Lakes, rivers and built-up areas, once loaded. */
  detail?: Detail;
}

/** Shapes grouped by the zoom from which they are shown and by where they are. */
export interface Layer {
  z: number;
  path: Path2D;
  /** The box they all fit in, in world coordinates, so ones off screen can be skipped. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Shapes are grouped by which of 64 x 64 squares of the world their middle falls in. */
const CELLS = 64;

export interface Detail {
  /** The 1:10m land and borders, for close views. */
  land: Path2D;
  borders: Path2D;
  urban: Layer[];
  lakes: Layer[];
  rivers: Layer[];
  /** Names of parts of towns, labelled when you're close. */
  hoods: Hoods | null;
}

let cached: Promise<Basemap> | null = null;

export function loadBasemap(): Promise<Basemap> {
  cached ??= import('world-atlas/countries-50m.json').then((mod) => countries(mod.default ?? mod));
  return cached;
}

/*
 * Some outlines cross the 180° line: Russia's far east, Wrangel Island, Fiji.
 * Natural Earth jumps from +180° to -180° there, which drawn as-is is a line
 * straight across the world, and filled it turns whole bands of latitude into
 * land. So each outline is unwrapped (longitude carries on past 180°), drawn,
 * and drawn again one world width over, where the part past the edge belongs.
 * Antarctica goes all the way round the pole and is drawn as it comes.
 */
function countries(file: unknown): { land: Path2D; borders: Path2D } {
  const topo = file as Topology<{ countries: GeometryCollection }>;
  const all = topo.objects.countries;
  const land = merge(topo, all.geometries as never) as MultiPolygon;
  const borders = mesh(topo, all, (a, b) => a !== b) as MultiLineString;
  return { land: polygons(land), borders: lines(borders) };
}

let detailCache: Promise<Detail> | null = null;

/** The second, larger download: drawn once it arrives, the map works without it. */
export function loadDetail(): Promise<Detail> {
  detailCache ??= Promise.all([
    import('../../data/areas.json'),
    import('../../data/rivers.json'),
    import('world-atlas/countries-10m.json'),
    loadHoods().catch(() => null),
  ]).then(([areas, rivers, fine, hoods]) => {
    type Topo = Topology<Record<string, GeometryCollection<{ z: number }>>>;
    const layer = (file: unknown, name: 'urban' | 'lakes' | 'rivers', close: boolean): Layer[] => {
      const topo = file as Topo;
      const groups = new Map<string, Layer>();
      const fc = feature(topo, topo.objects[name]) as unknown as FeatureCollection<Geometry, { z: number }>;
      for (const f of fc.features) {
        if (!f.geometry) continue;
        // Half-zoom steps are fine enough, and keep the number of paths small.
        const z = Math.floor((f.properties?.z ?? 7) * 2) / 2;
        const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        eachPoint(f.geometry, (lon, lat) => {
          const x = worldX(lon);
          const y = worldY(lat);
          if (x < b.x0) b.x0 = x;
          if (x > b.x1) b.x1 = x;
          if (y < b.y0) b.y0 = y;
          if (y > b.y1) b.y1 = y;
        });
        if (!(b.x1 >= b.x0)) continue;
        const key = `${z}|${Math.floor(((b.x0 + b.x1) / 2) * CELLS)}|${Math.floor(((b.y0 + b.y1) / 2) * CELLS)}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { z, path: new Path2D(), x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }));
        g.x0 = Math.min(g.x0, b.x0);
        g.y0 = Math.min(g.y0, b.y0);
        g.x1 = Math.max(g.x1, b.x1);
        g.y1 = Math.max(g.y1, b.y1);
        shape(g.path, f.geometry, close);
      }
      return [...groups.values()].sort((a, b) => a.z - b.z);
    };
    const a = areas.default ?? areas;
    return {
      ...countries(fine.default ?? fine),
      urban: layer(a, 'urban', true),
      lakes: layer(a, 'lakes', true),
      rivers: layer(rivers.default ?? rivers, 'rivers', false),
      hoods,
    };
  });
  return detailCache;
}

function eachPoint(g: Geometry, fn: (lon: number, lat: number) => void) {
  if (g.type === 'Point') fn(g.coordinates[0], g.coordinates[1]);
  else if (g.type === 'LineString' || g.type === 'MultiPoint') for (const c of g.coordinates) fn(c[0], c[1]);
  else if (g.type === 'Polygon' || g.type === 'MultiLineString') for (const r of g.coordinates) for (const c of r) fn(c[0], c[1]);
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates) for (const r of p) for (const c of r) fn(c[0], c[1]);
  else if (g.type === 'GeometryCollection') for (const part of g.geometries) eachPoint(part, fn);
}

function shape(path: Path2D, g: Geometry, close: boolean) {
  if (g.type === 'Polygon' || g.type === 'MultiLineString') for (const r of g.coordinates) ring(path, r, close);
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates) for (const r of p) ring(path, r, close);
  else if (g.type === 'LineString') ring(path, g.coordinates, close);
  else if (g.type === 'GeometryCollection') for (const part of g.geometries) shape(path, part, close);
}

function ring(path: Path2D, coords: Position[], close: boolean) {
  const lons = coords.map((c) => c[0]);
  for (let i = 1; i < lons.length; i++) {
    const d = lons[i] - lons[i - 1];
    if (d > 180) lons[i] -= 360 * Math.ceil((d - 180) / 360);
    else if (d < -180) lons[i] += 360 * Math.ceil((-d - 180) / 360);
  }
  const roundPole = close && Math.abs(lons[lons.length - 1] - lons[0]) > 180;
  const use = roundPole ? coords.map((c) => c[0]) : lons;
  const shifts = [0];
  if (!roundPole) {
    if (Math.max(...use) > 180) shifts.push(-360);
    if (Math.min(...use) < -180) shifts.push(360);
  }
  for (const shift of shifts) {
    for (let i = 0; i < coords.length; i++) {
      const x = worldX(use[i] + shift);
      const y = worldY(coords[i][1]);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    if (close) path.closePath();
  }
}

function polygons(mp: MultiPolygon): Path2D {
  const path = new Path2D();
  for (const polygon of mp.coordinates) for (const r of polygon) ring(path, r, true);
  return path;
}

function lines(ml: MultiLineString): Path2D {
  const path = new Path2D();
  for (const line of ml.coordinates) ring(path, line, false);
  return path;
}
