// Writes src/data/cities.json: towns and cities of 10,000 people or more, plus
// every capital, leaving out parts of cities (Kreuzberg is in Berlin), from GeoNames (CC BY 4.0) by way of the all-the-cities package.
// The site loads this file to name places without asking any server.
// Run with: npm run cities
import { writeFileSync } from 'node:fs';
import cities from 'all-the-cities';

const MIN_POPULATION = 10_000;
const keep = cities
  .filter((c) => (c.population >= MIN_POPULATION || c.featureCode === 'PPLC') && c.featureCode !== 'PPLX')
  .sort((a, b) => b.population - a.population);

const out = {
  source: 'GeoNames (geonames.org), CC BY 4.0, via the all-the-cities package',
  // Coordinates in hundredths of a degree (about a kilometre), population in thousands.
  names: keep.map((c) => c.name),
  countries: keep.map((c) => c.country),
  lat: keep.map((c) => Math.round(c.loc.coordinates[1] * 100)),
  lon: keep.map((c) => Math.round(c.loc.coordinates[0] * 100)),
  pop: keep.map((c) => Math.round(c.population / 1000)),
};
const url = new URL('../src/data/cities.json', import.meta.url);
writeFileSync(url, JSON.stringify(out));
console.log(`Wrote ${keep.length} places to ${url.pathname}`);
