// Builds the map's detail layers into src/data, from sources downloaded once
// into .map-sources (kept out of git). The site ships the results, so drawing
// them never asks any server for anything.
//
//   src/data/areas.json          lakes and built-up areas, as TopoJSON
//   src/data/rivers.json         rivers, as TopoJSON
//                                Natural Earth 1:10m, public domain
//   src/data/neighbourhoods.json names of parts of towns, such as Alfama or Kreuzberg
//                                GeoNames, CC BY 4.0
//
// Run with: npm run map   (it downloads what is missing, about 470 MB, first)
import { existsSync, mkdirSync, openAsBlob, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { BlobReader, ZipReader } from '@zip.js/zip.js';
import mapshaper from 'mapshaper';
import cities from 'all-the-cities';

const root = new URL('..', import.meta.url);
const sources = new URL('.map-sources/', root);
const data = new URL('src/data/', root);
mkdirSync(sources, { recursive: true });

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const files = {
  'ne_10m_lakes.geojson': NE + 'ne_10m_lakes.geojson',
  'ne_10m_lakes_europe.geojson': NE + 'ne_10m_lakes_europe.geojson',
  'ne_10m_rivers_lake_centerlines.geojson': NE + 'ne_10m_rivers_lake_centerlines.geojson',
  'ne_10m_rivers_europe.geojson': NE + 'ne_10m_rivers_europe.geojson',
  'ne_10m_urban_areas.geojson': NE + 'ne_10m_urban_areas.geojson',
  'allCountries.zip': 'https://download.geonames.org/export/dump/allCountries.zip',
};
for (const [name, url] of Object.entries(files)) {
  const to = new URL(name, sources);
  if (existsSync(to)) continue;
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}

const report = (name, text) => {
  console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB, ${(gzipSync(text).length / 1024).toFixed(0)} KB compressed`);
};

// ---- Water and built-up areas ---------------------------------------------------------
// One TopoJSON with three layers. Each shape keeps only `z`, the zoom from which
// Natural Earth means it to be shown, so a city view gets small rivers and a
// world view only the great ones.
const src = (n) => new URL(n, sources).pathname.replace(/^\/([A-Za-z]:)/, '$1');
// Two passes, because mapshaper simplifies everything read in together alike:
// areas keep a fifth of their points, rivers, thin and wiggly, most of theirs.
const pass = async (inputs, steps, file) => {
  const cmd = [`-i ${inputs.map(src).join(' ')} combine-files`, '-each "z = Math.round((min_zoom == null ? 7 : min_zoom) * 10) / 10" target=*', '-filter-fields z target=*', ...steps, `-o format=topojson quantization=400000 ${file} target=*`].join(' ');
  const text = (await mapshaper.applyCommands(cmd))[file];
  writeFileSync(new URL(file, data), text);
  report(file, text);
};
await pass(
  ['ne_10m_lakes.geojson', 'ne_10m_lakes_europe.geojson', 'ne_10m_urban_areas.geojson'],
  ['-merge-layers target=ne_10m_lakes,ne_10m_lakes_europe name=lakes force', '-rename-layers urban target=ne_10m_urban_areas', '-simplify 20% keep-shapes target=*'],
  'areas.json',
);
await pass(
  ['ne_10m_rivers_lake_centerlines.geojson', 'ne_10m_rivers_europe.geojson'],
  ['-merge-layers target=* name=rivers force', '-simplify 75% target=*'],
  'rivers.json',
);

// ---- Neighbourhoods ---------------------------------------------------------------------
// GeoNames calls a part of a town PPLX ("section of populated place"). Numbered
// districts ("Marseille 02") say nothing the town's name doesn't.
const zip = new ZipReader(new BlobReader(await openAsBlob(src('allCountries.zip'))));
const entry = (await zip.getEntries()).find((e) => e.filename === 'allCountries.txt');
const found = [];
let rest = '';
const decoder = new TextDecoder();
await entry.getData(
  new WritableStream({
    write(chunk) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        const c = line.split('\t');
        if (c[6] !== 'P' || c[7] !== 'PPLX') continue;
        const name = c[1];
        if (/\d/.test(name) || name.length > 40) continue;
        found.push({ name, lat: +c[4], lon: +c[5], pop: +c[14] || 0 });
      }
    },
  }),
);
await zip.close();

// Keep those in or near a town of 10,000 or more: a neighbourhood label is for finding
// your way in a town, and this keeps the file small.
const CELL = 0.5;
const grid = new Map();
for (const c of cities) {
  if (c.population < 10_000) continue;
  const [lon, lat] = c.loc.coordinates;
  const key = `${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`;
  (grid.get(key) ?? grid.set(key, []).get(key)).push([lat, lon, c.name]);
}
const nearTown = (n) => {
  const gy = Math.floor(n.lat / CELL);
  const gx = Math.floor(n.lon / CELL);
  const k = Math.cos((n.lat * Math.PI) / 180);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      for (const [lat, lon, name] of grid.get(`${gy + dy},${gx + dx}`) ?? []) {
        if (name === n.name) return false; // the town itself, not a part of it
        const km = Math.hypot(lat - n.lat, (lon - n.lon) * k) * 111;
        if (km < 15) return true;
      }
  return false;
};
// The same name twice within a kilometre or so is one place.
const seen = new Set();
const keep = found
  .filter(nearTown)
  .sort((a, b) => b.pop - a.pop)
  .filter((n) => {
    const key = `${n.name}|${Math.round(n.lat * 80)}|${Math.round(n.lon * 80)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

const hoods = JSON.stringify({
  source: 'GeoNames (geonames.org), CC BY 4.0',
  // Coordinates in ten-thousandths of a degree (about ten metres).
  names: keep.map((n) => n.name),
  lat: keep.map((n) => Math.round(n.lat * 1e4)),
  lon: keep.map((n) => Math.round(n.lon * 1e4)),
});
writeFileSync(new URL('neighbourhoods.json', data), hoods);
console.log(`${found.length} parts of towns in GeoNames, ${keep.length} kept`);
report('neighbourhoods.json', hoods);
console.log(`Sources: ${(Object.keys(files).reduce((s, n) => s + statSync(new URL(n, sources)).size, 0) / 1e6).toFixed(0)} MB in .map-sources`);
