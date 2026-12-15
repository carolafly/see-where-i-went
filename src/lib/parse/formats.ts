import type { Format, LatLon, LocationHistory, Trip, Visit } from '../types';

/*
 * One builder takes the entries of any of Google's four location formats and
 * collects them into points, visits and trips. Which format an entry belongs
 * to is decided by the key it sat under (or the root array), never by the file
 * name: people rename files, and Google has changed the names before.
 *
 *   locations         old Takeout Records.json
 *   timelineObjects   old Takeout Semantic Location History
 *   semanticSegments  Android Timeline.json
 *   rawSignals        Android Timeline.json, raw GPS fixes
 *   (root array)      iPhone location-history.json
 */

type Json = Record<string, any>;

export class HistoryBuilder {
  private t: number[] = [];
  private lat: number[] = [];
  private lon: number[] = [];
  readonly visits: Visit[] = [];
  readonly trips: Trip[] = [];
  readonly formats = new Set<Format>();

  /** Feed one entry from the scanner. Unknown keys are ignored. */
  add(key: string | null, value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const v = value as Json;
    switch (key) {
      case 'locations':
        return this.addRecord(v);
      case 'timelineObjects':
        return this.addSemantic(v);
      case 'semanticSegments':
        return this.addAndroidSegment(v);
      case 'rawSignals':
        return this.addAndroidSignal(v);
      case null:
        return this.addIosEntry(v);
    }
  }

  get pointCount(): number {
    return this.t.length;
  }

  private point(t: number, p: LatLon | null) {
    if (p === null || !Number.isFinite(t)) return;
    this.t.push(t);
    this.lat.push(p.lat);
    this.lon.push(p.lon);
  }

  // ---- Records.json --------------------------------------------------------

  private addRecord(v: Json) {
    const p = fromE7(v.latitudeE7, v.longitudeE7);
    const t = time(v.timestampMs ?? v.timestamp);
    if (p && t !== null) {
      this.formats.add('records');
      this.point(t, p);
    }
  }

  // ---- Semantic Location History ---------------------------------------------

  private addSemantic(v: Json) {
    if (v.placeVisit) {
      const pv = v.placeVisit;
      const loc = pv.location ?? {};
      const p = fromE7(loc.latitudeE7, loc.longitudeE7) ?? fromE7(pv.centerLatE7, pv.centerLngE7);
      const span = duration(pv.duration);
      if (p && span) {
        this.formats.add('semantic');
        this.visits.push({ ...p, ...span, name: loc.name || undefined, placeId: loc.placeId || undefined, semanticType: loc.semanticType || undefined });
      }
    } else if (v.activitySegment) {
      const a = v.activitySegment;
      const from = fromE7(a.startLocation?.latitudeE7, a.startLocation?.longitudeE7);
      const to = fromE7(a.endLocation?.latitudeE7, a.endLocation?.longitudeE7);
      const span = duration(a.duration);
      if (!span) return;
      this.formats.add('semantic');
      if (from && to) this.trips.push({ ...span, from, to, mode: a.activityType || undefined, meters: num(a.distance) });
      for (const raw of a.simplifiedRawPath?.points ?? []) {
        this.point(time(raw.timestampMs ?? raw.timestamp) ?? NaN, fromE7(raw.latE7 ?? raw.latitudeE7, raw.lngE7 ?? raw.longitudeE7));
      }
    }
  }

  // ---- Android Timeline.json ---------------------------------------------------

  private addAndroidSegment(v: Json) {
    const start = time(v.startTime);
    const end = time(v.endTime);
    if (start === null || end === null) return;
    this.formats.add('android');
    if (v.visit) {
      const top = v.visit.topCandidate ?? {};
      const p = parseLatLng(top.placeLocation?.latLng ?? top.placeLocation);
      if (p) this.visits.push({ ...p, start, end, placeId: top.placeId || undefined, semanticType: top.semanticType || undefined });
    }
    if (v.activity) {
      const a = v.activity;
      const from = parseLatLng(a.start?.latLng ?? a.start);
      const to = parseLatLng(a.end?.latLng ?? a.end);
      if (from && to) this.trips.push({ start, end, from, to, mode: a.topCandidate?.type || undefined, meters: num(a.distanceMeters) });
    }
    for (const step of v.timelinePath ?? []) this.point(time(step.time) ?? NaN, parseLatLng(step.point));
  }

  private addAndroidSignal(v: Json) {
    const pos = v.position;
    if (!pos) return;
    const t = time(pos.timestamp);
    const p = parseLatLng(pos.LatLng ?? pos.latLng);
    if (t !== null && p) {
      this.formats.add('android');
      this.point(t, p);
    }
  }

  // ---- iPhone location-history.json --------------------------------------------

  private addIosEntry(v: Json) {
    const start = time(v.startTime);
    const end = time(v.endTime);
    if (start === null || end === null) return;
    if (v.visit) {
      const top = v.visit.topCandidate ?? {};
      const p = parseLatLng(top.placeLocation);
      if (p) {
        this.formats.add('ios');
        this.visits.push({ ...p, start, end, placeId: top.placeID || top.placeId || undefined, semanticType: top.semanticType || undefined });
      }
    } else if (v.activity) {
      const a = v.activity;
      const from = parseLatLng(a.start);
      const to = parseLatLng(a.end);
      if (from && to) {
        this.formats.add('ios');
        this.trips.push({ start, end, from, to, mode: a.topCandidate?.type || undefined, meters: num(a.distanceMeters) });
      }
    } else if (Array.isArray(v.timelinePath)) {
      this.formats.add('ios');
      for (const step of v.timelinePath) {
        const offset = num(step.durationMinutesOffsetFromStartTime) ?? 0;
        this.point(start + offset * 60_000, parseLatLng(step.point));
      }
    }
  }

  /** Sorts points by time, drops exact duplicates, and hands back the result. */
  finish(): LocationHistory {
    const n = this.t.length;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => this.t[a] - this.t[b]);
    const t = new Float64Array(n);
    const lat = new Float32Array(n);
    const lon = new Float32Array(n);
    let m = 0;
    for (const i of order) {
      if (m > 0 && t[m - 1] === this.t[i] && lat[m - 1] === Math.fround(this.lat[i]) && lon[m - 1] === Math.fround(this.lon[i])) continue;
      t[m] = this.t[i];
      lat[m] = this.lat[i];
      lon[m] = this.lon[i];
      m++;
    }
    this.visits.sort((a, b) => a.start - b.start);
    this.trips.sort((a, b) => a.start - b.start);
    return {
      points: { t: t.slice(0, m), lat: lat.slice(0, m), lon: lon.slice(0, m) },
      visits: this.visits,
      trips: this.trips,
      formats: [...this.formats].sort(),
    };
  }
}

// ---- Small readers shared by the formats ---------------------------------------

/**
 * Degrees times ten million, as integers. Old Takeout exports had an overflow
 * bug that wrote some values as if unsigned: anything past 180 degrees had
 * 2^32 too much and is wrapped back.
 */
export function fromE7(latE7: unknown, lonE7: unknown): LatLon | null {
  let la = num(latE7);
  let lo = num(lonE7);
  if (la === undefined || lo === undefined) return null;
  if (la > 900000000) la -= 4294967296;
  if (lo > 1800000000) lo -= 4294967296;
  return valid(la / 1e7, lo / 1e7);
}

/** Reads "38.7223°, -9.1393°" (Android) or "geo:38.7223,-9.1393" (iPhone). */
export function parseLatLng(text: unknown): LatLon | null {
  if (typeof text !== 'string') return null;
  const m = /(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text);
  if (!m) return null;
  return valid(Number(m[1]), Number(m[2]));
}

/** Milliseconds from an epoch-ms string or number, or an ISO 8601 timestamp. */
export function time(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function duration(d: Json | undefined): { start: number; end: number } | null {
  if (!d) return null;
  const start = time(d.startTimestampMs ?? d.startTimestamp);
  const end = time(d.endTimestampMs ?? d.endTimestamp);
  return start === null || end === null ? null : { start, end };
}

function num(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function valid(lat: number, lon: number): LatLon | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  // 0,0 is in the Gulf of Guinea; in these exports it means "no fix".
  if (lat === 0 && lon === 0) return null;
  return { lat, lon };
}
