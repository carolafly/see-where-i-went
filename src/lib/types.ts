/** The Google location formats we can read. */
export type Format =
  | 'records' // old Takeout: Records.json / "Location History.json"
  | 'semantic' // old Takeout: Semantic Location History/<year>/<year>_<MONTH>.json
  | 'android' // on-device export from Android: Timeline.json
  | 'ios'; // on-device export from Google Maps on iPhone: location-history.json

export interface LatLon {
  lat: number;
  lon: number;
}

/** A place where the person stayed for a while. */
export interface Visit extends LatLon {
  start: number; // ms since epoch
  end: number;
  name?: string;
  placeId?: string;
  /** Google's guess at what the place is to the person: HOME, WORK, INFERRED_HOME... */
  semanticType?: string;
  /** True when we worked the stay out from raw points, because the file had no visits. */
  derived?: boolean;
}

/** A movement between two places. */
export interface Trip {
  start: number;
  end: number;
  from: LatLon;
  to: LatLon;
  /** Google's activity guess, e.g. IN_PASSENGER_VEHICLE, WALKING, FLYING. */
  mode?: string;
  meters?: number;
}

/**
 * Every timestamped position, stored by column so a few million points stay
 * small: lat and lon as float32 (about a metre of precision), time as float64.
 */
export interface PointColumns {
  t: Float64Array;
  lat: Float32Array;
  lon: Float32Array;
}

export interface LocationHistory {
  points: PointColumns;
  visits: Visit[];
  trips: Trip[];
  formats: Format[];
}

export interface Summary {
  points: number;
  visits: number;
  trips: number;
  formats: Format[];
  /** First and last timestamp across everything, or null if there is nothing. */
  range: { start: number; end: number } | null;
  years: number[];
  bounds: { south: number; west: number; north: number; east: number } | null;
}

/** What the page hands the worker. */
export type HistoryInput =
  | { kind: 'files'; files: File[] }
  | { kind: 'sample' };

export type ToWorker = { type: 'load'; input: HistoryInput };

export type FromWorker =
  | { type: 'progress'; done: number; total: number; label: string }
  | { type: 'loaded'; summary: Summary; history: LocationHistory; sample: boolean }
  | { type: 'error'; message: string };
