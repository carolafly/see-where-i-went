import { describe, expect, it } from 'vitest';
import cityFile from '../data/cities.json';
import { prepare, yearRange } from './atlas';
import { countryName, gazetteer } from './cities';
import { buildGeo, insightsFor, nameTowns } from './insights';
import { parseSources } from './parse';
import { stringSource } from './parse/source';
import { completeHistory } from './parse/stays';
import { groupPlaces, nightsOf } from './places';
import { buildStory, toAndroid, toRecords } from './sample';
import { summarise } from './summary';

const gaz = gazetteer(cityFile);

describe('the town list', () => {
  it('names the nearest town and its country', () => {
    expect(gaz.nearest({ lat: 38.7139, lon: -9.1334 })?.name).toBe('Lisbon');
    expect(gaz.nearest({ lat: 40.4168, lon: -3.7038 })?.name).toBe('Madrid');
    expect(gaz.nearest({ lat: 0, lon: -140 })).toBeNull(); // the middle of the Pacific
    expect(countryName('PT')).toBe('Portugal');
  });

  it('finds towns across the antimeridian', () => {
    // Just east of the 180th meridian; Labasa, Fiji, is about 75 km west across it.
    expect(gaz.nearest({ lat: -16.4, lon: -179.9 }, 100)?.name).toBe('Labasa');
  });
});

describe('places and nights', () => {
  it('counts a night when the stay covers 3 am local time', () => {
    // Lisbon is about 0 h from UTC by longitude: 22:00 to 08:00 covers one 3 am.
    expect(nightsOf({ start: Date.UTC(2024, 0, 1, 22), end: Date.UTC(2024, 0, 2, 8), lon: -9 })).toEqual([19724, 19724]);
    expect(nightsOf({ start: Date.UTC(2024, 0, 2, 9), end: Date.UTC(2024, 0, 2, 17), lon: -9 })).toBeNull();
  });

  it('groups stays by Google place, or by distance without one', () => {
    const base = { start: 0, end: 3_600_000 };
    const { places, placeOf } = groupPlaces([
      { ...base, lat: 38.7139, lon: -9.1334 },
      { ...base, lat: 38.7141, lon: -9.1336 }, // 30 m away: same place
      { ...base, lat: 38.7369, lon: -9.1427 }, // 2.6 km away: another
      { ...base, lat: 1, lon: 1, placeId: 'x' },
      { ...base, lat: 50, lon: 50, placeId: 'x' }, // same Google place, wherever it says
    ]);
    expect(places).toHaveLength(3);
    expect([...placeOf]).toEqual([0, 0, 1, 2, 2]);
  });
});

async function load(text: string, name: string) {
  const h = completeHistory(await parseSources([stringSource(name, text)]));
  const s = summarise(h);
  const d = prepare(h, s.range!);
  const geo = buildGeo(h.visits);
  return { h, full: s.range!, d, geo, towns: nameTowns(geo, gaz) };
}

describe('insights from the sample year', () => {
  const story = buildStory();

  it('finds home, the towns, countries, nights away and the far points', async () => {
    const { d, geo, towns } = await load(toAndroid(story), 'Timeline.json');
    const i = insightsFor(d, geo, towns, gaz, yearRange(2024));
    expect(i.home?.lat).toBeCloseTo(38.7139, 3);
    expect(i.home?.lon).toBeCloseTo(-9.1334, 3);
    expect(i.top[0].city.name).toBe('Lisbon');
    expect(i.top[0].nights).toBeGreaterThan(300);
    expect(i.countries.sort()).toEqual(['ES', 'PT']);
    expect(i.top.map((t) => t.city.name)).toEqual(expect.arrayContaining(['Madrid', 'Sevilla']));
    // Trips away: 2 nights in Porto, 1 in Coimbra, 3 in Madrid, 2 in Sevilla, repeated through the year.
    expect(i.nightsAway).toBeGreaterThan(10);
    expect(i.farthest?.city?.name).toBe('Madrid');
    expect(i.farthest!.km).toBeGreaterThan(450);
    expect(i.longest!.km).toBeGreaterThan(450);
  });

  it('finds the same home from raw Records.json positions', async () => {
    const { d, geo, towns } = await load(toRecords(story), 'Records.json');
    const i = insightsFor(d, geo, towns, gaz, yearRange(2024));
    expect(i.home?.lat).toBeCloseTo(38.7139, 2);
    expect(i.top[0].city.name).toBe('Lisbon');
  });

  it('follows the time range', async () => {
    const { d, geo, towns } = await load(toAndroid(story), 'Timeline.json');
    const jan = insightsFor(d, geo, towns, gaz, { start: Date.UTC(2024, 0, 1), end: Date.UTC(2024, 0, 31) });
    // January holds one trip: two nights in Porto.
    expect(jan.countries).toEqual(['PT']);
    expect(jan.nightsAway).toBe(2);
    expect(jan.top.map((t) => t.city.name)).toContain('Porto');
  });
});

describe('towns, not districts', () => {
  it('names Berlin rather than its districts or the towns at its edge', () => {
    expect(gaz.nearest({ lat: 52.531, lon: 13.383 })?.name).toBe('Berlin'); // Mitte, near Tiergarten
    expect(gaz.nearest({ lat: 52.497, lon: 13.412 })?.name).toBe('Berlin'); // Kreuzberg
    expect(gaz.nearest({ lat: 52.535, lon: 13.2 })?.name).toBe('Berlin'); // Spandau, at the western edge
    expect(gaz.nearest({ lat: 50.093, lon: 14.45 })?.name).toBe('Prague'); // Karlín
    expect(gaz.nearest({ lat: 52.408, lon: 12.56 })?.name).toBe('Brandenburg an der Havel'); // a town of its own, 70 km out
  });
});

describe('narrowing to a place', () => {
  it('keeps only what happened in Spain, then only in Madrid', async () => {
    const { narrow, tripTowns } = await import('./where');
    const { h, full, d, geo, towns } = await load(toAndroid(buildStory()), 'Timeline.json');
    const ends = tripTowns(h.trips, gaz);
    const all = insightsFor(d, geo, towns, gaz, full);
    expect(all.byCountry.map((c) => c.code)).toEqual(['PT', 'ES']); // Portugal has the most nights

    const spain = narrow(h, geo, towns, ends, { country: 'ES' });
    const es = insightsFor(prepare(spain.history, full), spain.geo, towns, gaz, full);
    expect(es.countries).toEqual(['ES']);
    expect(es.top.map((t) => t.city.name).sort()).toEqual(['Madrid', 'Sevilla']);
    // Every journey kept starts or ends in Spain: Lisbon to Madrid counts, Lisbon to Porto doesn't.
    expect(spain.history.trips.length).toBeGreaterThan(0);
    expect(spain.history.trips.every((j) => j.from.lon > -7.5 || j.to.lon > -7.5)).toBe(true);
    // Positions from stays in Spain and the journeys to and from them, still in time order.
    const { t, lon } = spain.history.points;
    expect(t.length).toBeGreaterThan(0);
    expect(t.length).toBeLessThan(h.points.t.length / 2);
    const tripTime = (x: number) => spain.history.trips.some((j) => x >= j.start && x <= j.end);
    expect([...lon].every((x, i) => x > -7.5 || tripTime(t[i]))).toBe(true);
    expect(t.every((x, i) => i === 0 || t[i - 1] <= x)).toBe(true);

    const madrid = all.top.find((x) => x.city.name === 'Madrid')!.city;
    const m = narrow(h, geo, towns, ends, { country: 'ES', city: madrid });
    const mi = insightsFor(prepare(m.history, full), m.geo, towns, gaz, full);
    expect(mi.top.map((x) => x.city.name)).toEqual(['Madrid']);
    expect(mi.top[0].nights).toBe(all.top.find((x) => x.city.name === 'Madrid')!.nights);
    expect(mi.longest?.to?.name ?? mi.longest?.from?.name).toBe('Madrid');
  });
});

describe('the place under a click', () => {
  it('finds the nearest stay and sums its place, and never opens a hidden home', async () => {
    const { spotAt, mapLinks } = await import('./spot');
    const { hideZones } = await import('./map/privacy');
    const { worldX, worldY } = await import('./map/mercator');
    const { d, geo, towns, full } = await load(toAndroid(buildStory()), 'Timeline.json');
    const near = (lat: number, lon: number) => ({ x: worldX(lon), y: worldY(lat), r: 0.00002 }); // about 2 km at this latitude
    const madrid = spotAt(d, geo, towns, full, near(40.4168, -3.7038), [])!;
    expect(madrid.city?.name).toBe('Madrid');
    expect(madrid.stays).toBeGreaterThan(0);
    expect(madrid.nights).toBeGreaterThan(0);
    expect(madrid.last).toBeGreaterThan(madrid.first);
    expect(spotAt(d, geo, towns, full, near(0, -30), [])).toBeNull(); // the middle of the Atlantic

    // Home: found without zones, hidden with them.
    const home = geo.places.places[geo.homes[0]];
    const zones = hideZones([home], () => 0.5);
    expect(spotAt(d, geo, towns, full, near(home.lat, home.lon), [])?.place.id).toBe(home.id);
    expect(spotAt(d, geo, towns, full, near(home.lat, home.lon), zones)?.place.id).not.toBe(home.id);

    expect(mapLinks({ lat: 40.4168, lon: -3.7038 }).osm).toBe('https://www.openstreetmap.org/?mlat=40.41680&mlon=-3.70380#map=17/40.41680/-3.70380');
  });
});

describe('parts of towns', () => {
  it('finds the nearest name, only within reach', async () => {
    const { hoodsFrom, nearestHood, hoodsIn } = await import('./hoods');
    const { worldX, worldY } = await import('./map/mercator');
    // Made-up names a little apart in Lisbon.
    const h = hoodsFrom({ names: ['Old Quarter', 'Hill Top'], lat: [387110, 387200], lon: [-91300, -91450] });
    expect(nearestHood(h, 38.7112, -9.1302)).toBe('Old Quarter');
    expect(nearestHood(h, 38.7199, -9.1449)).toBe('Hill Top');
    expect(nearestHood(h, 38.8, -9.13)).toBeNull(); // about 10 km away
    const x = worldX(-9.13);
    const y = worldY(38.711);
    expect(hoodsIn(h, x - 1e-5, y - 1e-5, x + 1e-5, y + 1e-5).map((i) => h.names[i])).toEqual(['Old Quarter']);
  });
});
