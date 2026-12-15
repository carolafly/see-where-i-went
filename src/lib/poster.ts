import { boundsOf, type AtlasData, type Range } from './atlas';
import type { Basemap } from './map/basemap';
import { drawBase, drawData, type Label, type MapMode, type Palette, type Zone } from './map/layers';
import { fitBounds } from './map/mercator';

/*
 * The poster: the map of the selected time with its numbers underneath, as a
 * PNG to keep or share. Because a poster is made to be shown, home is always
 * hidden on it, whatever the switch on the page says.
 */

export interface PosterText {
  title: string;
  figures: [value: string, label: string][];
  credit: string;
}

export interface PosterColours extends Palette {
  paper: string;
  muted: string;
}

/** The poster's size in CSS pixels; it is drawn at twice this. */
export const POSTER = { width: 900, map: 880, band: 300, scale: 2 };

export async function renderPoster(opts: {
  base: Basemap | null;
  data: AtlasData;
  range: Range;
  mode: MapMode;
  colours: PosterColours;
  zones: Zone[];
  labels: Label[];
  text: PosterText;
}): Promise<Blob> {
  const { width, map, band, scale } = POSTER;
  const height = map + band;
  await Promise.all(['600 34px "Red Hat Display"', '500 13px "Red Hat Text"', '400 15px "Red Hat Text"', '500 30px "Red Hat Mono"'].map((f) => document.fonts.load(f)));

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;

  // The map, fitted to the selected time. Replay has no single picture, so it becomes Journeys.
  const size = { width, height: map };
  const b = boundsOf(opts.data, opts.range);
  const view = b ? fitBounds(b, size, 80, 13) : { x: 0.5, y: 0.5, z: 1 };
  const f = { view, size, dpr: scale };
  drawBase(ctx, opts.base, f, opts.colours, opts.zones);
  const layer = document.createElement('canvas');
  layer.width = canvas.width;
  layer.height = map * scale;
  const mode = opts.mode === 'replay' ? 'journeys' : opts.mode;
  drawData(layer.getContext('2d')!, mode, opts.data, opts.range, f, opts.colours, { zones: opts.zones, labels: opts.labels });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);

  // The band underneath: title, figures, credit.
  const c = opts.colours;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = c.paper;
  ctx.fillRect(0, map, width, band);
  ctx.fillStyle = c.ink;
  ctx.fillRect(0, map, width, 1.5);
  const pad = 40;
  ctx.textBaseline = 'alphabetic';
  ctx.font = '600 34px "Red Hat Display", sans-serif';
  const lines = wrap(ctx, opts.text.title, width - 2 * pad).slice(0, 2);
  lines.forEach((line, i) => ctx.fillText(line, pad, map + 64 + i * 40));

  const top = map + 64 + lines.length * 40 + 28;
  const col = (width - 2 * pad) / opts.text.figures.length;
  opts.text.figures.forEach(([value, label], i) => {
    const x = pad + i * col;
    ctx.fillStyle = c.ink;
    ctx.font = '500 30px "Red Hat Mono", monospace';
    ctx.fillText(value, x, top + 30);
    ctx.fillStyle = c.muted;
    ctx.font = '400 15px "Red Hat Text", sans-serif';
    ctx.fillText(label, x, top + 54);
  });

  ctx.fillStyle = c.muted;
  ctx.font = '400 13px "Red Hat Text", sans-serif';
  ctx.fillText(opts.text.credit, pad, height - 28);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The poster could not be drawn.'))), 'image/png'));
}

/** Splits text into lines no wider than `max`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
