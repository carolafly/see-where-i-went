import { describe, expect, it } from 'vitest';
import { JsonItemScanner } from './parse/scan';
import { fromE7, parseLatLng, time } from './parse/formats';
import { parseSources } from './parse';
import { isLocationPath, stringSource } from './parse/source';
import { buildStory, toAndroid, toIos, toRecords, toSemantic } from './sample';
import { summarise } from './summary';

function scanAll(text: string, chunkSize: number) {
  const items: [string | null, unknown][] = [];
  const s = new JsonItemScanner((k, v) => items.push([k, v]));
  for (let i = 0; i < text.length; i += chunkSize) s.write(text.slice(i, i + chunkSize));
  s.end();
  return items;
}

describe('JsonItemScanner', () => {
  const doc = {
    locations: [{ a: 1, s: 'brace } and [ and "quote" and \\ slash' }, { b: [1, { c: 2 }] }],
    'weird \"key\"': [{ x: 1 }],
    userLocationProfile: { frequentPlaces: [{ p: 1 }] },
    plain: 5,
    list: [1, 2, 3],
  };
  const text = JSON.stringify(doc, null, 1);

  it('emits each array element and object value of a root object, at any chunk size', () => {
    for (const size of [1, 2, 7, 64, text.length]) {
      expect(scanAll(text, size)).toEqual([
        ['locations', doc.locations[0]],
        ['locations', doc.locations[1]],
        ['weird "key"', { x: 1 }],
        ['userLocationProfile', doc.userLocationProfile],
      ]);
    }
  });

  it('emits root array elements with a null key', () => {
    const arr = [{ a: 1 }, 'skip', [2], { b: '}' }];
    expect(scanAll(JSON.stringify(arr), 3)).toEqual([[null, { a: 1 }], [null, [2]], [null, { b: '}' }]]);
  });

  it('skips a byte-order mark and throws on a cut-off file', () => {
    expect(scanAll('﻿{"locations":[{"a":1}]}', 4)).toEqual([['locations', { a: 1 }]]);
    expect(() => scanAll('{"locations":[{"a":1},{"b":', 5)).toThrow(/ended early/);
  });
});

describe('field readers', () => {
  it('reads E7 degrees, including the old unsigned overflow', () => {
    expect(fromE7(387223000, -91393000)).toEqual({ lat: 38.7223, lon: -9.1393 });
    expect(fromE7(4294967296 - 91393000, 387223000)?.lat).toBeCloseTo(-9.1393, 6);
    expect(fromE7(0, 0)).toBeNull();
    expect(fromE7('x', 1)).toBeNull();
  });

  it('reads Android and iPhone coordinate strings', () => {
    expect(parseLatLng('38.7223°, -9.1393°')).toEqual({ lat: 38.7223, lon: -9.1393 });
    expect(parseLatLng('geo:38.7223,-9.1393')).toEqual({ lat: 38.7223, lon: -9.1393 });
    expect(parseLatLng('nowhere')).toBeNull();
    expect(parseLatLng('geo:95,10')).toBeNull();
  });

  it('reads epoch strings and ISO times with offsets', () => {
    expect(time('1700000000000')).toBe(1700000000000);
    expect(time('2024-08-14T10:42:00.000+01:00')).toBe(Date.parse('2024-08-14T09:42:00Z'));
    expect(time('')).toBeNull();
  });
});

describe('the four formats', () => {
  const story = buildStory({ days: 120 });
  const firstVisit = story.visits[0];

  it('the sample story has visits and moves', () => {
    expect(story.visits.length).toBeGreaterThan(200);
    expect(story.moves.length).toBe(story.visits.length - 1);
    expect(story.moves.some((m) => m.mode === 'FLYING')).toBe(true);
  });

  it('reads Records.json as points only', async () => {
    const h = await parseSources([stringSource('Records.json', toRecords(story), 4096)]);
    expect(h.formats).toEqual(['records']);
    expect(h.visits).toHaveLength(0);
    expect(h.points.t.length).toBeGreaterThan(1000);
    // Sorted by time.
    for (let i = 1; i < h.points.t.length; i++) expect(h.points.t[i]).toBeGreaterThanOrEqual(h.points.t[i - 1]);
  });

  it('reads Semantic Location History across monthly files', async () => {
    const files = toSemantic(story);
    expect(Object.keys(files).length).toBeGreaterThanOrEqual(4);
    const h = await parseSources(Object.entries(files).map(([path, text]) => stringSource(path, text, 1000)));
    expect(h.formats).toEqual(['semantic']);
    expect(h.visits).toHaveLength(story.visits.length);
    expect(h.trips).toHaveLength(story.moves.length);
    expect(h.visits[0]).toMatchObject({ start: firstVisit.start, name: 'Home', semanticType: 'TYPE_HOME' });
    expect(h.visits[0].lat).toBeCloseTo(firstVisit.place.lat, 5);
    expect(h.trips.find((t) => t.mode === 'FLYING')?.meters).toBeGreaterThan(400_000);
  });

  it('reads Android Timeline.json', async () => {
    const h = await parseSources([stringSource('Timeline.json', toAndroid(story), 777)]);
    expect(h.formats).toEqual(['android']);
    expect(h.visits).toHaveLength(story.visits.length);
    expect(h.trips).toHaveLength(story.moves.length);
    expect(h.visits[0].start).toBe(firstVisit.start);
    expect(h.visits[0].lon).toBeCloseTo(firstVisit.place.lon, 5);
    expect(h.points.t.length).toBeGreaterThan(story.moves.length);
  });

  it('reads iPhone location-history.json', async () => {
    const h = await parseSources([stringSource('location-history.json', toIos(story), 999)]);
    expect(h.formats).toEqual(['ios']);
    expect(h.visits).toHaveLength(story.visits.length);
    expect(h.trips).toHaveLength(story.moves.length);
    expect(h.trips[0].from.lat).toBeCloseTo(story.moves[0].from.lat, 5);
    expect(h.trips[0].mode).toBe('in passenger vehicle');
  });

  it('merges several files and sums progress in bytes', async () => {
    const a = stringSource('Records.json', toRecords(story));
    const b = stringSource('Timeline.json', toAndroid(story));
    const seen: number[] = [];
    const h = await parseSources([a, b], (done) => seen.push(done));
    expect(h.formats).toEqual(['android', 'records']);
    expect(seen.at(-1)).toBe(a.size + b.size);
  });

  it('summarises counts, range, years and bounds', async () => {
    const h = await parseSources([stringSource('Timeline.json', toAndroid(story))]);
    const s = summarise(h);
    expect(s.years).toEqual([2024]);
    expect(s.range?.start).toBe(firstVisit.start);
    expect(s.bounds!.north).toBeGreaterThan(40); // reached Porto, Coimbra or Madrid
    expect(s.bounds!.west).toBeLessThan(-9);
  });

  it('finds nothing in an unrelated JSON file', async () => {
    const h = await parseSources([stringSource('Settings.json', JSON.stringify({ createdTime: 'x', deviceSettings: [{ a: 1 }] }))]);
    expect(summarise(h).range).toBeNull();
  });
});

describe('Takeout zips', () => {
  it('opens a zip, reads only its location files, and streams them', async () => {
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js/index-native.js');
    const story = buildStory({ days: 30 });
    const writer = new ZipWriter(new BlobWriter('application/zip'));
    await writer.add('Takeout/Location History (Timeline)/Records.json', new TextReader(toRecords(story)));
    await writer.add('Takeout/Location History (Timeline)/Settings.json', new TextReader('{"locations":[{"latitudeE7":1,"longitudeE7":1,"timestamp":"2024-01-01T00:00:00Z"}]}'));
    await writer.add('Takeout/YouTube/history/watch-history.json', new TextReader('[]'));
    const blob = await writer.close();
    const zip = new File([blob], 'takeout-20240101.zip');

    const { openSources } = await import('./parse/source');
    const opened = await openSources([zip]);
    expect(opened.sources.map((s) => s.name)).toEqual(['Records.json']);
    const h = await parseSources(opened.sources);
    await opened.close();
    expect(h.formats).toEqual(['records']);
    expect(h.points.t.length).toBeGreaterThan(100);
  });

  it('explains a file that is not a zip', async () => {
    const { openSources } = await import('./parse/source');
    await expect(openSources([new File(['hello'], 'photos.zip')])).rejects.toThrow(/doesn’t look like a zip/);
  });
});

describe('Takeout paths', () => {
  it('scans only the files that can hold location history', () => {
    expect(isLocationPath('Takeout/Location History (Timeline)/Records.json')).toBe(true);
    expect(isLocationPath('Takeout/Location History/Semantic Location History/2019/2019_MARCH.json')).toBe(true);
    expect(isLocationPath('Takeout/Location History (Timeline)/Settings.json')).toBe(false);
    expect(isLocationPath('Takeout/Location History (Timeline)/Timeline Edits.json')).toBe(false);
    expect(isLocationPath('Takeout/YouTube/history/watch-history.json')).toBe(false);
  });
});

describe('stays and journeys from raw points', () => {
  it('finds the stays and the trips between them in Records.json', async () => {
    const { completeHistory } = await import('./parse/stays');
    const story = buildStory({ days: 60 });
    const h = completeHistory(await parseSources([stringSource('Records.json', toRecords(story))]));
    // Short stops with only one or two fixes can't be seen, but the long ones must be.
    const long = story.visits.filter((v) => v.end - v.start >= 3 * 3_600_000);
    const found = long.filter((v) => h.visits.some((s) => s.start <= v.end && s.end >= v.start && Math.abs(s.lat - v.place.lat) < 0.002));
    expect(found.length / long.length).toBeGreaterThan(0.9);
    expect(h.visits.every((v) => v.derived)).toBe(true);
    expect(h.trips.length).toBeGreaterThan(h.visits.length * 0.5);
    expect(h.trips.some((t) => (t.meters ?? 0) > 200_000)).toBe(true); // a trip away
  });

  it('leaves files that already have visits alone', async () => {
    const { completeHistory } = await import('./parse/stays');
    const story = buildStory({ days: 20 });
    const h = completeHistory(await parseSources([stringSource('Timeline.json', toAndroid(story))]));
    expect(h.visits.some((v) => v.derived)).toBe(false);
    expect(h.trips).toHaveLength(story.moves.length);
  });
});

describe('stays with stray positions', () => {
  it('keeps one stay through a few far-off fixes, and ends it when you really leave', async () => {
    const { detectStays } = await import('./parse/stays');
    const M = 60_000;
    const t0 = Date.UTC(2024, 0, 1);
    const t: number[] = [];
    const lat: number[] = [];
    const lon: number[] = [];
    const add = (min: number, la: number, lo: number) => (t.push(t0 + min * M), lat.push(la), lon.push(lo));
    // An hour at home with ~20 m of noise, interrupted by two cell fixes about 800 m away.
    for (let m = 0; m <= 60; m += 2) {
      if (m === 20 || m === 22) add(m, 52.5372, 13.383);
      else add(m, 52.53 + ((m % 6) - 3) * 0.00006, 13.383 + ((m % 4) - 2) * 0.00008);
    }
    // Then leaving for good: 2 km away for an hour.
    for (let m = 62; m <= 122; m += 2) add(m, 52.548, 13.383);
    const stays = detectStays({ t: Float64Array.from(t), lat: Float32Array.from(lat), lon: Float32Array.from(lon) });
    expect(stays).toHaveLength(2);
    expect(stays[0].end - stays[0].start).toBe(60 * M);
    expect(stays[0].lat).toBeCloseTo(52.53, 3); // the strays didn't pull the middle
    expect(stays[1].start).toBe(t0 + 62 * M);
  });
});

describe('a Takeout made after 2024', () => {
  it('says the history is on the phone, with steps for the phone it names', async () => {
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js/index-native.js');
    const { openSources } = await import('./parse/source');
    const takeout = async (settings: object) => {
      const writer = new ZipWriter(new BlobWriter('application/zip'));
      await writer.add('Takeout/Timeline/Settings.json', new TextReader(JSON.stringify(settings)));
      await writer.add('Takeout/My Activity/Maps/My Activity.html', new TextReader('<html></html>'));
      return new File([await writer.close()], 'takeout-20261215.zip');
    };
    const iphone = await openSources([await takeout({ timelineEnabled: true, deviceSettings: [{ platformType: 'IOS' }, { platformType: 'IOS' }] })]);
    expect(iphone.sources).toEqual([]);
    expect(iphone.hint).toMatch(/^This Takeout has no location history/);
    expect(iphone.hint).toContain('On your iPhone, open Google Maps');
    expect(iphone.hint).not.toContain('Android');
    const android = await openSources([await takeout({ deviceSettings: [{ platformType: 'ANDROID' }] })]);
    expect(android.hint).toContain('On your Android phone');
    expect(android.hint).not.toContain('iPhone');
    const unknown = await openSources([await takeout({})]);
    expect(unknown.hint).toContain('iPhone');
    expect(unknown.hint).toContain('Android');
  });
});
