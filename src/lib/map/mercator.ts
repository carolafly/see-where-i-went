/*
 * Web Mercator, the projection every street map uses. "World" coordinates run
 * 0 to 1 across and down; at zoom z the whole world is 256 * 2^z CSS pixels.
 */

export const MAX_LAT = 85.0511287798;
export const TILE = 256;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 15;

/** The centre of the screen in world coordinates, and the zoom. */
export interface View {
  x: number;
  y: number;
  z: number;
}

export interface Size {
  width: number;
  height: number;
}

export const worldX = (lon: number) => (lon + 180) / 360;

export function worldY(lat: number): number {
  const l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const s = Math.sin((l * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

export const lonOf = (x: number) => x * 360 - 180;
export const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

export const scaleOf = (z: number) => TILE * 2 ** z;

/** Where a world point lands on screen, in CSS pixels. */
export function toScreen(wx: number, wy: number, view: View, size: Size): [number, number] {
  const s = scaleOf(view.z);
  return [(wx - view.x) * s + size.width / 2, (wy - view.y) * s + size.height / 2];
}

export function toWorld(sx: number, sy: number, view: View, size: Size): [number, number] {
  const s = scaleOf(view.z);
  return [view.x + (sx - size.width / 2) / s, view.y + (sy - size.height / 2) / s];
}

/** Keeps the zoom in range and the world on screen. */
export function clampView(v: View, size: Size): View {
  const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z));
  const s = scaleOf(z);
  const halfW = Math.min(0.5, size.width / 2 / s);
  const halfH = Math.min(0.5, size.height / 2 / s);
  return {
    z,
    x: Math.max(halfW, Math.min(1 - halfW, v.x)),
    y: Math.max(halfH, Math.min(1 - halfH, v.y)),
  };
}

/** Zooms by dz while keeping the world point under (sx, sy) where it is. */
export function zoomAround(v: View, dz: number, sx: number, sy: number, size: Size): View {
  const [wx, wy] = toWorld(sx, sy, v, size);
  const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z + dz));
  const s = scaleOf(z);
  return clampView({ z, x: wx - (sx - size.width / 2) / s, y: wy - (sy - size.height / 2) / s }, size);
}

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** The view that shows the bounds with some padding, never closer than maxZoom. */
export function fitBounds(b: Bounds, size: Size, padding = 48, maxZoom = 12): View {
  const x0 = worldX(b.west);
  const x1 = worldX(b.east);
  const y0 = worldY(b.north);
  const y1 = worldY(b.south);
  const w = Math.max(1, size.width - padding * 2);
  const h = Math.max(1, size.height - padding * 2);
  const span = Math.max((x1 - x0) / w, (y1 - y0) / h, 1e-12);
  const z = Math.min(maxZoom, Math.log2(1 / span / TILE));
  return clampView({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z }, size);
}

/** Metres across one CSS pixel at the screen centre. */
export function metresPerPixel(view: View): number {
  const lat = latOf(view.y);
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / scaleOf(view.z);
}
