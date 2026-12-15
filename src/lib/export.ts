import { lowerBound, overlaps, type Range } from './atlas';
import type { LocationHistory } from './types';

/*
 * Your data, the selected time of it, in two common formats. These are for
 * you, not for sharing: home is included, as it is in your own file.
 */

const iso = (t: number) => new Date(t).toISOString();
const fix = (n: number) => +n.toFixed(6);

/** Every position as a CSV row: time,latitude,longitude. Returned in parts so a big file never becomes one huge string. */
export function positionsCsv(h: LocationHistory, r: Range): string[] {
  const { t, lat, lon } = h.points;
  const a = lowerBound(t, r.start);
  const b = lowerBound(t, r.end + 1);
  const parts = ['time,latitude,longitude\n'];
  let chunk = '';
  for (let i = a; i < b; i++) {
    chunk += `${iso(t[i])},${fix(lat[i])},${fix(lon[i])}\n`;
    if (chunk.length > 1 << 20) {
      parts.push(chunk);
      chunk = '';
    }
  }
  if (chunk) parts.push(chunk);
  return parts;
}

/** Stays as points and journeys as lines, in GeoJSON (coordinates are longitude, latitude). */
export function staysGeoJson(h: LocationHistory, r: Range): string {
  const features: object[] = [];
  for (const v of h.visits) {
    if (!overlaps(v, r)) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [fix(v.lon), fix(v.lat)] },
      properties: { kind: 'stay', start: iso(v.start), end: iso(v.end), ...(v.name ? { name: v.name } : {}) },
    });
  }
  for (const j of h.trips) {
    if (!overlaps(j, r)) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[fix(j.from.lon), fix(j.from.lat)], [fix(j.to.lon), fix(j.to.lat)]] },
      properties: { kind: 'journey', start: iso(j.start), end: iso(j.end), ...(j.mode ? { mode: j.mode } : {}), ...(j.meters ? { metres: Math.round(j.meters) } : {}) },
    });
  }
  return JSON.stringify({ type: 'FeatureCollection', features });
}

/** A file name such as see-where-i-went-2024-03-01-to-2024-08-14.csv. */
export function fileName(r: Range, ext: string): string {
  const day = (t: number) => iso(t).slice(0, 10);
  return `see-where-i-went-${day(r.start)}-to-${day(r.end)}.${ext}`;
}

/** Saves a blob through the browser's own download, without sending it anywhere. */
export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
