import type { GeometryCollection, Topology } from 'topojson-specification';
import { merge, mesh } from 'topojson-client';
import type { MultiLineString, MultiPolygon, Position } from 'geojson';
import { worldX, worldY } from './mercator';

/*
 * The world map ships with the site: Natural Earth's 1:50m countries, by way
 * of the world-atlas package. Nothing is fetched from a tile server, so
 * looking around the map tells nobody where you are looking.
 */

export interface Basemap {
  /** Land, in world coordinates (0 to 1). */
  land: Path2D;
  /** Borders between countries. */
  borders: Path2D;
}

let cached: Promise<Basemap> | null = null;

export function loadBasemap(): Promise<Basemap> {
  cached ??= import('world-atlas/countries-50m.json').then((mod) => {
    const topo = (mod.default ?? mod) as unknown as Topology<{ countries: GeometryCollection }>;
    const countries = topo.objects.countries;
    const land = merge(topo, countries.geometries as never) as MultiPolygon;
    const borders = mesh(topo, countries, (a, b) => a !== b) as MultiLineString;
    return { land: polygons(land), borders: lines(borders) };
  });
  return cached;
}

function ring(path: Path2D, coords: Position[], close: boolean) {
  for (let i = 0; i < coords.length; i++) {
    const x = worldX(coords[i][0]);
    const y = worldY(coords[i][1]);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  if (close) path.closePath();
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
