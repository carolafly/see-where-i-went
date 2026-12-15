import { contourDensity } from 'd3-contour';
import type { MultiPolygon } from 'geojson';
import { lowerBound, overlaps, pointSpan, type AtlasData, type Range } from '../atlas';
import { MAX_GAP_MS, positionAt, type Track } from '../replay';
import type { Basemap, Detail, Layer } from './basemap';
import { hoodsIn } from '../hoods';
import { latOf, lonOf, scaleOf, worldX, worldY, type Size, type View } from './mercator';

/** The theme's colours, read from its CSS tokens, as the canvas needs them. */
export interface Palette {
  water: string;
  land: string;
  ink: string;
  grid: string;
  contour: string;
  /** Built-up areas, a shade off the land. */
  urban: string;
  accent: string;
  /** The accent as bytes, for writing pixels directly. */
  accentRgb: [number, number, number];
}

export type MapMode = 'contours' | 'points' | 'journeys' | 'replay';

export interface ReplayState {
  track: Track;
  time: number;
}

/** A circle that hides home: nothing inside it is drawn. World coordinates. */
export interface Zone {
  x: number;
  y: number;
  r: number;
}

/** A place name drawn on the map. World coordinates. */
export interface Label {
  x: number;
  y: number;
  text: string;
}

export interface Overlay {
  zones: Zone[];
  labels: Label[];
}

const zoneAt = (o: Overlay, x: number, y: number): Zone | undefined => o.zones.find((z) => (x - z.x) ** 2 + (y - z.y) ** 2 < z.r * z.r);

interface Frame {
  view: View;
  size: Size;
  dpr: number;
}

// ---- The world ------------------------------------------------------------------------

export function drawBase(ctx: CanvasRenderingContext2D, base: Basemap | null, f: Frame, p: Palette, hide: Zone[] = []) {
  const { view, size, dpr } = f;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = p.water;
  ctx.fillRect(0, 0, size.width, size.height);
  if (base) {
    const s = scaleOf(view.z);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (size.width / 2 - view.x * s), dpr * (size.height / 2 - view.y * s));
    // The finer outlines only where they show: zoomed out they cost time and add nothing.
    const fine = base.detail && view.z >= FINE_ZOOM ? base.detail : null;
    const land = fine?.land ?? base.land;
    ctx.fillStyle = p.land;
    ctx.fill(land, 'evenodd');
    if (base.detail) drawDetailBase(ctx, base.detail, f, p);
    ctx.strokeStyle = p.ink;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 0.8 / s;
    ctx.stroke(fine?.borders ?? base.borders);
    ctx.globalAlpha = 0.5;
    ctx.stroke(land);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  drawGraticule(ctx, f, p);
  if (base?.detail?.hoods && view.z >= HOOD_ZOOM) drawHoods(ctx, base.detail, f, p, hide);
}

/** From this zoom (a country across the screen) the map uses Natural Earth's 1:10m outlines. */
export const FINE_ZOOM = 5;

/** From this zoom (a town across the screen) parts of towns are named. */
export const HOOD_ZOOM = 11.5;
const HOOD_FONT = '500 11.5px "Red Hat Text", ui-sans-serif, sans-serif';

/** Names of parts of towns, quieter than your own places, never inside a hidden home. */
function drawHoods(ctx: CanvasRenderingContext2D, d: Detail, { view, size }: Frame, p: Palette, hide: Zone[]) {
  const h = d.hoods!;
  const s = scaleOf(view.z);
  const half = { w: size.width / 2 / s, h: size.height / 2 / s };
  ctx.font = HOOD_FONT;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  const taken: [number, number, number, number][] = [];
  for (const i of hoodsIn(h, view.x - half.w, view.y - half.h, view.x + half.w, view.y + half.h)) {
    if (hide.some((z) => (h.x[i] - z.x) ** 2 + (h.y[i] - z.y) ** 2 < z.r * z.r)) continue;
    const x = (h.x[i] - view.x) * s + size.width / 2;
    const y = (h.y[i] - view.y) * s + size.height / 2;
    const w = ctx.measureText(h.names[i]).width;
    const box: [number, number, number, number] = [x - w / 2 - 6, y - 9, x + w / 2 + 6, y + 9];
    if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    taken.push(box);
    ctx.lineWidth = 3;
    ctx.strokeStyle = p.land;
    ctx.globalAlpha = 0.85;
    ctx.strokeText(h.names[i], x, y);
    ctx.fillStyle = p.ink;
    ctx.globalAlpha = 0.6;
    ctx.fillText(h.names[i], x, y);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'start';
}

const STEPS = [30, 15, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005];

/** Latitude and longitude lines, spaced so three to eight cross the screen. */
function drawGraticule(ctx: CanvasRenderingContext2D, { view, size }: Frame, p: Palette) {
  const s = scaleOf(view.z);
  const left = view.x - size.width / 2 / s;
  const right = view.x + size.width / 2 / s;
  const top = view.y - size.height / 2 / s;
  const bottom = view.y + size.height / 2 / s;
  const across = (right - left) * 360;
  const step = STEPS.find((st) => across / st >= 3) ?? STEPS[STEPS.length - 1];
  ctx.strokeStyle = p.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lon = Math.ceil(lonOf(left) / step) * step; lon <= lonOf(right); lon += step) {
    const x = Math.round((worldX(lon) - view.x) * s + size.width / 2) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size.height);
  }
  const south = Math.max(-80, latOf(Math.min(1, bottom)));
  const north = Math.min(80, latOf(Math.max(0, top)));
  for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
    const y = Math.round((worldY(lat) - view.y) * s + size.height / 2) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(size.width, y);
  }
  ctx.stroke();
}

/**
 * Built-up areas, lakes and rivers, each from the zoom Natural Earth gives it:
 * the great rivers from the world view, a town's own river once you're close.
 */
function drawDetailBase(ctx: CanvasRenderingContext2D, d: Detail, { view, size }: Frame, p: Palette) {
  const z = view.z;
  const s = scaleOf(z);
  // What's on screen, with a little margin for river widths.
  const hw = (size.width / 2 + 8) / s;
  const hh = (size.height / 2 + 8) / s;
  const shown = (l: Layer) => l.z <= z + 0.5 && l.x1 >= view.x - hw && l.x0 <= view.x + hw && l.y1 >= view.y - hh && l.y0 <= view.y + hh;
  ctx.fillStyle = p.urban;
  for (const l of d.urban) if (shown(l)) ctx.fill(l.path);
  ctx.fillStyle = p.water;
  for (const l of d.lakes) if (shown(l)) ctx.fill(l.path, 'evenodd');
  ctx.strokeStyle = p.water;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Natural Earth's rivers are drawn for whole regions and can be a kilometre out, so in a
  // town, where that would put the river on the wrong street, they fade away.
  const fade = Math.max(0, Math.min(1, RIVER_FADE + 1 - z));
  if (!fade) return;
  ctx.globalAlpha = fade;
  // Thicker as you zoom in, from a hairline to about three pixels, and the bigger rivers a little more.
  for (const l of d.rivers) {
    if (!shown(l)) continue;
    const px = Math.max(0.6, Math.min(3, (z - l.z) * 0.45 + 0.8));
    ctx.lineWidth = px / s;
    ctx.stroke(l.path);
  }
  ctx.globalAlpha = 1;
}

/** Rivers fade out over the zoom step after this one. */
const RIVER_FADE = 10.5;

// ---- Your data --------------------------------------------------------------------------

export function drawData(ctx: CanvasRenderingContext2D, mode: MapMode, d: AtlasData, r: Range, f: Frame, p: Palette, o: Overlay, replay?: ReplayState | null) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
  if (mode === 'replay') {
    if (replay) drawReplay(ctx, d, r, f, p, o, replay);
  } else if (mode === 'points') drawPoints(ctx, d, r, f, p, o);
  else if (mode === 'journeys') drawJourneys(ctx, d, r, f, p, o);
  else if (f.view.z >= DETAIL_ZOOM) drawDetail(ctx, d, r, f, p, o);
  else drawContours(ctx, d, r, f, p, o);
  drawZones(ctx, f, p, o);
  drawLabels(ctx, f, p, o);
}

/** From this zoom (a city across the screen) Contours shows each stay and the paths between them. */
export const DETAIL_ZOOM = 11;

/** A silence longer than this breaks the path: we don't know which way you went. */
const PATH_GAP_MS = 30 * 60_000;

/** Up close: the paths you moved along, and a dot for each place you stayed, bigger for longer. */
function drawDetail(ctx: CanvasRenderingContext2D, d: AtlasData, r: Range, { view, size }: Frame, p: Palette, o: Overlay) {
  const s = scaleOf(view.z);
  const cx = size.width / 2 - view.x * s;
  const cy = size.height / 2 - view.y * s;
  const M = 200;
  const off = (x: number, y: number) => x < -M || y < -M || x > size.width + M || y > size.height + M;

  // Paths: every position joined to the next, unless there was a long silence, a hidden home, or both ends are off screen.
  const [a, b] = pointSpan(d, r);
  ctx.beginPath();
  let pen = false;
  let px = 0;
  let py = 0;
  for (let i = a; i < b; i++) {
    const x = d.px[i] * s + cx;
    const y = d.py[i] * s + cy;
    const broken = i === a || d.t[i] - d.t[i - 1] > PATH_GAP_MS || (o.zones.length > 0 && zoneAt(o, d.px[i], d.py[i]));
    if (broken || (off(x, y) && off(px, py))) {
      pen = false;
    }
    if (o.zones.length && zoneAt(o, d.px[i], d.py[i])) {
      px = x;
      py = y;
      continue;
    }
    if (pen) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    pen = true;
    px = x;
    py = y;
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = p.land;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = p.contour;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Stays: totalled per 8-pixel spot, so a place you went back to often is one dot.
  const spots = new Map<number, { x: number; y: number; hours: number }>();
  for (let i = 0; i < d.visits.length; i++) {
    const v = d.visits[i];
    if (!overlaps(v, r)) continue;
    if (o.zones.length && zoneAt(o, d.vx[i], d.vy[i])) continue;
    const x = d.vx[i] * s + cx;
    const y = d.vy[i] * s + cy;
    if (off(x, y)) continue;
    const hours = Math.max(0.25, (Math.min(v.end, r.end) - Math.max(v.start, r.start)) / 3_600_000);
    const key = Math.floor(x / 8) * 100_000 + Math.floor(y / 8);
    const spot = spots.get(key);
    if (spot) spot.hours += hours;
    else spots.set(key, { x, y, hours });
  }
  // Smallest last, so a short stop next to a long stay stays visible.
  for (const q of [...spots.values()].sort((m, n) => n.hours - m.hours)) {
    const rad = Math.min(16, 3.5 + 1.5 * Math.sqrt(q.hours));
    ctx.beginPath();
    ctx.arc(q.x, q.y, rad, 0, Math.PI * 2);
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
}

let scratch: OffscreenCanvas | HTMLCanvasElement | null = null;

/** Every position as a 2-pixel square; where many fall on one square it gets more solid. */
function drawPoints(ctx: CanvasRenderingContext2D, d: AtlasData, r: Range, { view, size }: Frame, p: Palette, o: Overlay) {
  const CELL = 2;
  const w = Math.ceil(size.width / CELL);
  const h = Math.ceil(size.height / CELL);
  const counts = new Uint16Array(w * h);
  const s = scaleOf(view.z) / CELL;
  const ox = w / 2 - view.x * s;
  const oy = h / 2 - view.y * s;
  const [a, b] = pointSpan(d, r);
  for (let i = a; i < b; i++) {
    const x = Math.floor(d.px[i] * s + ox);
    const y = Math.floor(d.py[i] * s + oy);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    if (o.zones.length && zoneAt(o, d.px[i], d.py[i])) continue;
    const k = y * w + x;
    if (counts[k] < 65535) counts[k]++;
  }
  const img = new ImageData(w, h);
  const [cr, cg, cb] = p.accentRgb;
  for (let k = 0; k < counts.length; k++) {
    const c = counts[k];
    if (!c) continue;
    const o = k * 4;
    img.data[o] = cr;
    img.data[o + 1] = cg;
    img.data[o + 2] = cb;
    img.data[o + 3] = Math.min(255, 120 + 32 * Math.log2(c));
  }
  if (!scratch || scratch.width !== w || scratch.height !== h) {
    scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  }
  (scratch.getContext('2d') as CanvasRenderingContext2D).putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scratch, 0, 0, w * CELL, h * CELL);
}

/**
 * The signature view: time spent, drawn as survey contours. Hours are totalled
 * per spot on screen, then square-rooted, so a home with thousands of hours
 * makes the highest hill without flattening a weekend away into nothing.
 */
function drawContours(ctx: CanvasRenderingContext2D, d: AtlasData, r: Range, { view, size }: Frame, p: Palette, o: Overlay) {
  const s = scaleOf(view.z);
  const BAND = 14;
  const margin = BAND * 3;
  const SPOT = 2;
  const spots = new Map<number, { x: number; y: number; hours: number }>();
  for (let i = 0; i < d.visits.length; i++) {
    const v = d.visits[i];
    if (!overlaps(v, r)) continue;
    if (o.zones.length && zoneAt(o, d.vx[i], d.vy[i])) continue;
    const x = (d.vx[i] - view.x) * s + size.width / 2;
    const y = (d.vy[i] - view.y) * s + size.height / 2;
    if (x < -margin || y < -margin || x > size.width + margin || y > size.height + margin) continue;
    const hours = Math.max(0.25, (Math.min(v.end, r.end) - Math.max(v.start, r.start)) / 3_600_000);
    const key = Math.floor(x / SPOT) * 100_000 + Math.floor(y / SPOT);
    const spot = spots.get(key);
    if (spot) spot.hours += hours;
    else spots.set(key, { x, y, hours });
  }
  if (!spots.size) return;
  const list = [...spots.values()];
  const xs = list.map((q) => q.x);
  const ys = list.map((q) => q.y);
  const ws = list.map((q) => Math.sqrt(q.hours));

  const density = contourDensity<number>()
    .x((i) => xs[i])
    .y((i) => ys[i])
    .weight((i) => ws[i])
    .size([Math.ceil(size.width), Math.ceil(size.height)])
    .cellSize(4)
    .bandwidth(BAND);
  // density.contours is in d3-contour 4 but missing from its published types.
  type Contours = ((threshold: number) => MultiPolygon) & { max: number };
  const contours = (density as unknown as { contours(data: number[]): Contours }).contours(xs.map((_, i) => i));
  const LEVELS = 7;
  ctx.lineJoin = 'round';
  // One path per ring level, outermost first.
  const paths: Path2D[] = [];
  for (let k = LEVELS - 1; k >= 0; k--) {
    const geometry = contours((contours.max * 0.7) / 1.8 ** k);
    const path = new Path2D();
    for (const polygon of geometry.coordinates) {
      for (const ring of polygon) {
        ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        path.closePath();
      }
    }
    paths.push(path);
  }
  // A thin outline in the land colour under every ring first, so rings stay clear over the sea, the grid and borders.
  ctx.strokeStyle = p.land;
  ctx.globalAlpha = 0.75;
  ctx.lineWidth = 3.5;
  for (const path of paths) ctx.stroke(path);
  paths.forEach((path, n) => {
    const k = LEVELS - 1 - n;
    if (k === 0) {
      ctx.strokeStyle = p.accent;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.25;
    } else {
      ctx.strokeStyle = p.contour;
      // Outer rings fade a little, never below 70%.
      ctx.globalAlpha = 1 - (k / LEVELS) * 0.35;
      ctx.lineWidth = 1.35;
    }
    ctx.stroke(path);
  });
  ctx.globalAlpha = 1;

  // Each place you stayed, as a small ink mark, at most one per 3-pixel square.
  ctx.fillStyle = p.ink;
  const seen = new Set<number>();
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) {
    const key = Math.floor(xs[i] / 3) * 100_000 + Math.floor(ys[i] / 3);
    if (seen.has(key)) continue;
    seen.add(key);
    ctx.moveTo(xs[i] + 1.6, ys[i]);
    ctx.arc(xs[i], ys[i], 1.6, 0, Math.PI * 2);
  }
  ctx.fill();
}

/** Each journey as an arc from where you were to where you went, all bending the same way. */
function drawJourneys(ctx: CanvasRenderingContext2D, d: AtlasData, r: Range, { view, size }: Frame, p: Palette, o: Overlay) {
  const s = scaleOf(view.z);
  const cx = size.width / 2 - view.x * s;
  const cy = size.height / 2 - view.y * s;
  const arcs: number[] = [];
  for (let i = 0; i < d.trips.length; i++) {
    if (!overlaps(d.trips[i], r)) continue;
    // A journey to or from a hidden home ends at the middle of its circle instead.
    let [wx0, wy0, wx1, wy1] = [d.ax[i], d.ay[i], d.bx[i], d.by[i]];
    if (o.zones.length) {
      const za = zoneAt(o, wx0, wy0);
      const zb = zoneAt(o, wx1, wy1);
      if (za && za === zb) continue;
      if (za) [wx0, wy0] = [za.x, za.y];
      if (zb) [wx1, wy1] = [zb.x, zb.y];
    }
    const x0 = wx0 * s + cx;
    const y0 = wy0 * s + cy;
    const x1 = wx1 * s + cx;
    const y1 = wy1 * s + cy;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 2) continue;
    const bend = len * 0.2;
    const mx = (x0 + x1) / 2 - (dy / len) * bend;
    const my = (y0 + y1) / 2 + (dx / len) * bend;
    if (Math.max(x0, x1, mx) < 0 || Math.min(x0, x1, mx) > size.width || Math.max(y0, y1, my) < 0 || Math.min(y0, y1, my) > size.height) continue;
    arcs.push(x0, y0, mx, my, x1, y1);
  }
  const n = arcs.length / 6;
  if (!n) return;
  ctx.strokeStyle = p.accent;
  ctx.lineCap = 'round';
  ctx.lineWidth = n < 150 ? 2 : 1.5;
  ctx.globalAlpha = n < 300 ? 0.85 : Math.max(0.12, 0.85 * Math.sqrt(300 / n));
  ctx.setLineDash(n < 150 ? [7, 5] : []);
  ctx.beginPath();
  for (let k = 0; k < arcs.length; k += 6) {
    ctx.moveTo(arcs[k], arcs[k + 1]);
    ctx.quadraticCurveTo(arcs[k + 2], arcs[k + 3], arcs[k + 4], arcs[k + 5]);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Where journeys ended, once per 4-pixel square.
  ctx.fillStyle = p.ink;
  const seen = new Set<number>();
  ctx.beginPath();
  for (let k = 0; k < arcs.length; k += 6) {
    for (const [x, y] of [[arcs[k], arcs[k + 1]], [arcs[k + 4], arcs[k + 5]]]) {
      const key = Math.floor(x / 4) * 100_000 + Math.floor(y / 4);
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.moveTo(x + 2, y);
      ctx.arc(x, y, 2, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

// ---- Replay ----------------------------------------------------------------------------------

const TRAIL_MS = 3 * 86_400_000;

/** Every journey faint for context, the last three days as a fading line, and where you are now. */
function drawReplay(ctx: CanvasRenderingContext2D, d: AtlasData, r: Range, f: Frame, p: Palette, o: Overlay, rp: ReplayState) {
  const { view, size } = f;
  const s = scaleOf(view.z);
  const cx = size.width / 2 - view.x * s;
  const cy = size.height / 2 - view.y * s;

  ctx.strokeStyle = p.ink;
  ctx.globalAlpha = 0.14;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < d.trips.length; i++) {
    if (!overlaps(d.trips[i], r)) continue;
    if (o.zones.length && (zoneAt(o, d.ax[i], d.ay[i]) || zoneAt(o, d.bx[i], d.by[i]))) continue;
    ctx.moveTo(d.ax[i] * s + cx, d.ay[i] * s + cy);
    ctx.lineTo(d.bx[i] * s + cx, d.by[i] * s + cy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  const { track, time } = rp;
  const from = lowerBound(track.t, Math.max(r.start, time - TRAIL_MS));
  const to = lowerBound(track.t, time);
  const here = positionAt(track, time);
  ctx.strokeStyle = p.accent;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  // Older parts of the trail are fainter: drawn in eight bands by age.
  const BANDS = 8;
  for (let band = 0; band < BANDS; band++) {
    const t0 = time - TRAIL_MS * (1 - band / BANDS);
    const t1 = time - TRAIL_MS * (1 - (band + 1) / BANDS);
    ctx.globalAlpha = 0.15 + (0.85 * (band + 1)) / BANDS;
    ctx.beginPath();
    let pen = false;
    for (let i = Math.max(from, 1); i <= to; i++) {
      const ta = track.t[i - 1];
      if (ta < t0 || ta >= t1) continue;
      const end = i === to && here ? here : { x: track.x[i], y: track.y[i] };
      const ok = track.t[i] - ta <= MAX_GAP_MS && !(o.zones.length && (zoneAt(o, track.x[i - 1], track.y[i - 1]) || zoneAt(o, end.x, end.y)));
      if (!ok) {
        pen = false;
        continue;
      }
      if (!pen) ctx.moveTo(track.x[i - 1] * s + cx, track.y[i - 1] * s + cy);
      ctx.lineTo(end.x * s + cx, end.y * s + cy);
      pen = true;
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (here && !(o.zones.length && zoneAt(o, here.x, here.y))) {
    ctx.beginPath();
    ctx.arc(here.x * s + cx, here.y * s + cy, 7, 0, Math.PI * 2);
    ctx.fillStyle = p.accent;
    ctx.fill();
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

// ---- Home, hidden, and place names ----------------------------------------------------

const LABEL_FONT = '500 13px "Red Hat Text", ui-sans-serif, sans-serif';

/** Each hidden home as a plain dashed circle, at least 14 pixels across. */
function drawZones(ctx: CanvasRenderingContext2D, { view, size }: Frame, p: Palette, o: Overlay) {
  const s = scaleOf(view.z);
  for (const z of o.zones) {
    const x = (z.x - view.x) * s + size.width / 2;
    const y = (z.y - view.y) * s + size.height / 2;
    const r = Math.max(14, z.r * s);
    if (x + r < 0 || y + r < 0 || x - r > size.width || y - r > size.height) continue;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = p.land;
    ctx.fill();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, p, x + r + 6, y, 'Home, hidden');
  }
}

/** Place names, biggest first, skipping any that would overlap one already drawn. */
function drawLabels(ctx: CanvasRenderingContext2D, { view, size }: Frame, p: Palette, o: Overlay) {
  const s = scaleOf(view.z);
  ctx.font = LABEL_FONT;
  const taken: [number, number, number, number][] = [];
  for (const l of o.labels) {
    const x = (l.x - view.x) * s + size.width / 2;
    const y = (l.y - view.y) * s + size.height / 2;
    if (x < 0 || y < 0 || x > size.width || y > size.height) continue;
    if (o.zones.some((z) => Math.hypot(x - ((z.x - view.x) * s + size.width / 2), y - ((z.y - view.y) * s + size.height / 2)) < Math.max(14, z.r * s) + 4)) continue;
    const w = ctx.measureText(l.text).width;
    const box: [number, number, number, number] = [x - 4, y - 10, x + 10 + w, y + 10];
    if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    taken.push(box);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = p.ink;
    ctx.fill();
    label(ctx, p, x + 8, y, l.text);
  }
}

function label(ctx: CanvasRenderingContext2D, p: Palette, x: number, y: number, text: string) {
  ctx.font = LABEL_FONT;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = p.land;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = p.ink;
  ctx.fillText(text, x, y);
}
