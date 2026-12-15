import { contourDensity } from 'd3-contour';
import type { MultiPolygon } from 'geojson';
import { lowerBound, overlaps, pointSpan, type AtlasData, type Range } from '../atlas';
import { MAX_GAP_MS, positionAt, type Track } from '../replay';
import type { Basemap } from './basemap';
import { latOf, lonOf, scaleOf, worldX, worldY, type Size, type View } from './mercator';

/** The theme's colours, read from its CSS tokens, as the canvas needs them. */
export interface Palette {
  water: string;
  land: string;
  ink: string;
  grid: string;
  contour: string;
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

export function drawBase(ctx: CanvasRenderingContext2D, base: Basemap | null, f: Frame, p: Palette) {
  const { view, size, dpr } = f;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = p.water;
  ctx.fillRect(0, 0, size.width, size.height);
  if (base) {
    const s = scaleOf(view.z);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (size.width / 2 - view.x * s), dpr * (size.height / 2 - view.y * s));
    ctx.fillStyle = p.land;
    ctx.fill(base.land, 'evenodd');
    ctx.strokeStyle = p.ink;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 0.8 / s;
    ctx.stroke(base.borders);
    ctx.globalAlpha = 0.5;
    ctx.stroke(base.land);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  drawGraticule(ctx, f, p);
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

// ---- Your data --------------------------------------------------------------------------

export function drawData(ctx: CanvasRenderingContext2D, mode: MapMode, d: AtlasData, r: Range, f: Frame, p: Palette, o: Overlay, replay?: ReplayState | null) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
  if (mode === 'replay') {
    if (replay) drawReplay(ctx, d, r, f, p, o, replay);
  } else if (mode === 'points') drawPoints(ctx, d, r, f, p, o);
  else if (mode === 'journeys') drawJourneys(ctx, d, r, f, p, o);
  else drawContours(ctx, d, r, f, p, o);
  drawZones(ctx, f, p, o);
  drawLabels(ctx, f, p, o);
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
  for (let k = LEVELS - 1; k >= 0; k--) {
    const geometry = contours((contours.max * 0.7) / 1.8 ** k);
    ctx.beginPath();
    for (const polygon of geometry.coordinates) {
      for (const ring of polygon) {
        ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      }
    }
    if (k === 0) {
      ctx.strokeStyle = p.accent;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
    } else {
      ctx.strokeStyle = p.contour;
      ctx.globalAlpha = 0.95 - (k / LEVELS) * 0.5;
      ctx.lineWidth = 1;
    }
    ctx.stroke();
  }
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
