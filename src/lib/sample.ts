import { haversine } from './geo';
import type { LatLon } from './types';

/*
 * A made-up person's location history, generated the same way every time,
 * written out in all four of Google's formats. The app's "Try the sample"
 * button and the parser tests both use it, so nobody needs a real export to
 * work on this. The places are real cities; the person and their days are not.
 */

interface Place extends LatLon {
  id: string;
  name: string;
  semanticType?: string;
}

export interface StoryVisit {
  start: number;
  end: number;
  place: Place;
}

export interface StoryMove {
  start: number;
  end: number;
  from: Place;
  to: Place;
  mode: 'WALKING' | 'IN_PASSENGER_VEHICLE' | 'IN_TRAIN' | 'FLYING';
  meters: number;
  path: { t: number; lat: number; lon: number }[];
}

export interface Story {
  visits: StoryVisit[];
  moves: StoryMove[];
}

const P = (id: string, name: string, lat: number, lon: number, semanticType?: string): Place => ({ id, name, lat, lon, semanticType });

const HOME = P('sample-home', 'Home', 38.7139, -9.1334, 'HOME');
const WORK = P('sample-work', 'Office', 38.7369, -9.1427, 'WORK');
const CAFE = P('sample-cafe', 'Café on Rua da Rosa', 38.7134, -9.1446);
const TRIPS: { place: Place; mode: StoryMove['mode']; nights: number }[] = [
  { place: P('sample-porto', 'Porto', 41.1496, -8.611), mode: 'IN_TRAIN', nights: 2 },
  { place: P('sample-coimbra', 'Coimbra', 40.2033, -8.4103), mode: 'IN_PASSENGER_VEHICLE', nights: 1 },
  { place: P('sample-madrid', 'Madrid', 40.4168, -3.7038), mode: 'FLYING', nights: 3 },
  { place: P('sample-sevilla', 'Sevilla', 37.3891, -5.9845), mode: 'IN_PASSENGER_VEHICLE', nights: 2 },
];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A small seeded random generator, so the sample is the same on every run. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Builds the story: ordinary weeks in Lisbon, with a trip away every few weeks. */
export function buildStory(opts: { from?: string; days?: number; seed?: number } = {}): Story {
  const rnd = random(opts.seed ?? 7);
  const start0 = Date.parse(opts.from ?? '2024-01-01T00:00:00Z');
  const days = opts.days ?? 366;
  const visits: StoryVisit[] = [];
  const moves: StoryMove[] = [];
  let here = HOME;
  let at = start0;

  const stay = (place: Place, until: number) => {
    if (place !== here) throw new Error('stay must follow a move to the place');
    visits.push({ start: at, end: until, place });
    at = until;
  };
  const go = (to: Place, mode: StoryMove['mode']) => {
    const meters = haversine(here, to);
    const speed = { WALKING: 1.3, IN_PASSENGER_VEHICLE: 22, IN_TRAIN: 30, FLYING: 160 }[mode];
    const secs = Math.max(600, meters / speed + (mode === 'FLYING' ? 5400 : 0));
    const end = at + Math.round(secs * 1000);
    const steps = Math.max(2, Math.min(40, Math.round(secs / 300)));
    const path = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const wobble = mode === 'FLYING' ? 0 : Math.sin(f * Math.PI) * 0.01 * (rnd() - 0.5);
      path.push({ t: Math.round(at + f * (end - at)), lat: here.lat + (to.lat - here.lat) * f + wobble, lon: here.lon + (to.lon - here.lon) * f + wobble });
    }
    moves.push({ start: at, end, from: here, to, mode, meters: Math.round(meters), path });
    at = end;
    here = to;
  };

  let tripIndex = 0;
  for (let d = 0; d < days; d++) {
    const dayStart = start0 + d * DAY;
    const weekday = new Date(dayStart).getUTCDay();
    // Every fifth week, a trip away from Friday morning.
    if (weekday === 5 && Math.floor(d / 7) % 5 === 2) {
      const trip = TRIPS[tripIndex++ % TRIPS.length];
      stay(HOME, dayStart + 9 * HOUR);
      go(trip.place, trip.mode);
      stay(trip.place, dayStart + trip.nights * DAY + 15 * HOUR);
      go(HOME, trip.mode);
      d += trip.nights;
      continue;
    }
    if (at >= dayStart + 8 * HOUR) continue; // still away
    if (weekday >= 1 && weekday <= 5) {
      stay(HOME, dayStart + (8 + rnd()) * HOUR);
      go(WORK, 'IN_PASSENGER_VEHICLE');
      stay(WORK, dayStart + (17.5 + rnd()) * HOUR);
      go(HOME, 'IN_PASSENGER_VEHICLE');
    } else {
      stay(HOME, dayStart + (10 + rnd() * 2) * HOUR);
      go(CAFE, 'WALKING');
      stay(CAFE, at + (1 + rnd()) * HOUR);
      go(HOME, 'WALKING');
    }
  }
  stay(HOME, Math.max(at + HOUR, start0 + days * DAY - HOUR));
  return { visits, moves };
}

// ---- Writing the story in each of Google's formats ------------------------------

const e7 = (x: number) => Math.round(x * 1e7);
const deg = (p: LatLon) => `${p.lat.toFixed(7)}°, ${p.lon.toFixed(7)}°`;
const geo = (p: LatLon) => `geo:${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
/** ISO 8601 with a fixed +01:00 offset, as the phone exports write local time. */
const local = (ms: number) => new Date(ms + HOUR).toISOString().replace('Z', '+01:00');

/** A few fixes per hour while staying somewhere, a little scattered. */
function stayPoints(v: StoryVisit, seed: number) {
  const rnd = random(seed);
  const out = [];
  for (let t = v.start; t < v.end; t += 20 * 60_000 + rnd() * 40 * 60_000) {
    out.push({ t: Math.round(t), lat: v.place.lat + (rnd() - 0.5) * 0.0006, lon: v.place.lon + (rnd() - 0.5) * 0.0006 });
  }
  return out;
}

/** Old Takeout Records.json. */
export function toRecords(story: Story): string {
  const pts = [...story.visits.flatMap((v, i) => stayPoints(v, i)), ...story.moves.flatMap((m) => m.path)].sort((a, b) => a.t - b.t);
  return JSON.stringify({
    locations: pts.map((p, i) => ({
      latitudeE7: e7(p.lat),
      longitudeE7: e7(p.lon),
      accuracy: 12 + (i % 30),
      source: 'WIFI',
      // Older exports used timestampMs, newer ones an ISO timestamp: write both kinds.
      ...(i % 2 ? { timestampMs: String(p.t) } : { timestamp: new Date(p.t).toISOString() }),
    })),
  });
}

/** Old Takeout Semantic Location History: one file per month, keyed by path. */
export function toSemantic(story: Story): Record<string, string> {
  const months = new Map<string, unknown[]>();
  const push = (t: number, obj: unknown) => {
    const d = new Date(t);
    const name = d.toLocaleString('en', { month: 'long', timeZone: 'UTC' }).toUpperCase();
    const key = `Takeout/Location History (Timeline)/Semantic Location History/${d.getUTCFullYear()}/${d.getUTCFullYear()}_${name}.json`;
    if (!months.has(key)) months.set(key, []);
    months.get(key)!.push(obj);
  };
  const events = [
    ...story.visits.map((v) => ({ t: v.start, obj: { placeVisit: {
      location: { latitudeE7: e7(v.place.lat), longitudeE7: e7(v.place.lon), placeId: v.place.id, name: v.place.name, address: '', semanticType: v.place.semanticType ? `TYPE_${v.place.semanticType}` : undefined },
      duration: { startTimestamp: new Date(v.start).toISOString(), endTimestamp: new Date(v.end).toISOString() },
      placeConfidence: 'HIGH_CONFIDENCE',
    } } })),
    ...story.moves.map((m) => ({ t: m.start, obj: { activitySegment: {
      startLocation: { latitudeE7: e7(m.from.lat), longitudeE7: e7(m.from.lon) },
      endLocation: { latitudeE7: e7(m.to.lat), longitudeE7: e7(m.to.lon) },
      duration: { startTimestamp: new Date(m.start).toISOString(), endTimestamp: new Date(m.end).toISOString() },
      distance: m.meters,
      activityType: m.mode,
      confidence: 'HIGH',
      simplifiedRawPath: { points: m.path.filter((_, i) => i % 3 === 0).map((p) => ({ latE7: e7(p.lat), lngE7: e7(p.lon), accuracyMeters: 10, timestamp: new Date(p.t).toISOString() })) },
    } } })),
  ].sort((a, b) => a.t - b.t);
  for (const e of events) push(e.t, e.obj);
  return Object.fromEntries([...months].map(([k, objs]) => [k, JSON.stringify({ timelineObjects: objs })]));
}

/** Android on-device export, Timeline.json. */
export function toAndroid(story: Story): string {
  const segments = [
    ...story.visits.map((v) => ({ t: v.start, seg: {
      startTime: local(v.start), endTime: local(v.end), startTimeTimezoneUtcOffsetMinutes: 60, endTimeTimezoneUtcOffsetMinutes: 60,
      visit: { hierarchyLevel: 0, probability: 0.9, topCandidate: { placeId: v.place.id, semanticType: v.place.semanticType ?? 'UNKNOWN', probability: 0.8, placeLocation: { latLng: deg(v.place) } } },
    } })),
    ...story.moves.map((m) => ({ t: m.start, seg: {
      startTime: local(m.start), endTime: local(m.end),
      activity: { start: { latLng: deg(m.from) }, end: { latLng: deg(m.to) }, distanceMeters: m.meters, probability: 0.95, topCandidate: { type: m.mode, probability: 0.9 } },
    } })),
    ...story.moves.map((m) => ({ t: m.start + 1, seg: {
      startTime: local(m.start), endTime: local(m.end),
      timelinePath: m.path.map((p) => ({ point: deg(p), time: local(p.t) })),
    } })),
  ].sort((a, b) => a.t - b.t);
  const rawSignals = story.visits.filter((_, i) => i % 10 === 0).map((v) => ({
    position: { LatLng: deg(v.place), accuracyMeters: 20, altitudeMeters: 40, source: 'WIFI', timestamp: local(v.start + 60_000) },
  }));
  return JSON.stringify({
    semanticSegments: segments.map((s) => s.seg),
    rawSignals,
    userLocationProfile: { frequentPlaces: [{ placeId: HOME.id, placeLocation: deg(HOME), label: 'HOME' }, { placeId: WORK.id, placeLocation: deg(WORK), label: 'WORK' }] },
  });
}

/** iPhone export from Google Maps, location-history.json. */
export function toIos(story: Story): string {
  const entries = [
    ...story.visits.map((v) => ({ t: v.start, e: {
      startTime: local(v.start), endTime: local(v.end),
      visit: { hierarchyLevel: '0', probability: '0.9', topCandidate: { probability: '0.8', semanticType: v.place.semanticType ?? 'Unknown', placeID: v.place.id, placeLocation: geo(v.place) } },
    } })),
    ...story.moves.map((m) => ({ t: m.start, e: {
      startTime: local(m.start), endTime: local(m.end),
      activity: { probability: '0.95', start: geo(m.from), end: geo(m.to), distanceMeters: String(m.meters), topCandidate: { type: m.mode.toLowerCase().replace(/_/g, ' '), probability: '0.9' } },
    } })),
    ...story.moves.map((m) => ({ t: m.start + 1, e: {
      startTime: local(m.start), endTime: local(m.end),
      timelinePath: m.path.map((p) => ({ point: geo(p), durationMinutesOffsetFromStartTime: String(Math.round((p.t - m.start) / 60_000)) })),
    } })),
  ].sort((a, b) => a.t - b.t);
  return JSON.stringify(entries.map((x) => x.e));
}
