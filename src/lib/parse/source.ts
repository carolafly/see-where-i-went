// The "native" build decompresses with the browser's own DecompressionStream, so
// it needs no WebAssembly (which our Content-Security-Policy doesn't allow).
import { BlobReader, TextWriter, ZipReader, configure } from '@zip.js/zip.js/index-native.js';

// We already run inside a Web Worker; zip.js must not spawn its own (blob: workers
// would also be blocked by our Content-Security-Policy).
configure({ useWebWorkers: false });

/** One JSON document to scan, read as a stream of text so it never sits in memory whole. */
export interface Source {
  name: string;
  /** Uncompressed size in bytes, for progress. */
  size: number;
  /** Text chunks; calls onBytes with the bytes read so far. */
  chunks(onBytes: (read: number) => void): AsyncIterable<string>;
}

export interface OpenedSources {
  sources: Source[];
  /** Why there is nothing to read, when a Takeout zip turns out to hold no location history. */
  hint?: string;
  close(): Promise<void>;
}

const IPHONE_STEPS = 'On your iPhone, open Google Maps, tap your profile picture, then Settings, Location & Privacy and Export Timeline data, and choose Save to Files. Drop the location-history.json it saves here, or open this page on the phone and choose it there.';
const ANDROID_STEPS = 'On your Android phone, open the Settings app, then Location, Location services, Timeline and Export Timeline data. Drop the .json file it saves here, or open this page on the phone and choose it there.';

/**
 * Since 2024 Google keeps Timeline on the phone, and a Takeout zip carries
 * only its settings. Those settings name the phones, so we can say which
 * steps to follow.
 */
export function takeoutHint(settingsJson: string | null): string {
  let platforms: string[] = [];
  try {
    const d = settingsJson ? JSON.parse(settingsJson) : null;
    platforms = (d?.deviceSettings ?? []).map((x: { platformType?: string }) => String(x.platformType ?? '').toUpperCase());
  } catch {
    // Unreadable settings: give both sets of steps.
  }
  const ios = platforms.includes('IOS');
  const android = platforms.includes('ANDROID');
  const steps = ios && !android ? IPHONE_STEPS : android && !ios ? ANDROID_STEPS : `${IPHONE_STEPS} ${ANDROID_STEPS}`;
  return `This Takeout has no location history in it: since 2024, Google keeps your Timeline on your phone instead. ${steps}`;
}

/**
 * Inside a Takeout zip, only these files can hold location history. A full
 * Takeout can carry every Google product, so we never scan the rest.
 */
const LOCATION_PATH = /(location history|timeline|semantic location|records\.json|location-history)/i;
const NOT_HISTORY = /(settings\.json|timeline edits\.json|encrypted backups)/i;

export function isLocationPath(path: string): boolean {
  return path.toLowerCase().endsWith('.json') && LOCATION_PATH.test(path) && !NOT_HISTORY.test(path);
}

export async function openSources(files: File[]): Promise<OpenedSources> {
  const sources: Source[] = [];
  const readers: ZipReader<Blob>[] = [];
  let hint: string | undefined;

  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) {
      sources.push({ name: file.name, size: file.size, chunks: (onBytes) => textChunks(file.stream(), onBytes) });
    } else if (lower.endsWith('.zip')) {
      const reader = new ZipReader(new BlobReader(file));
      readers.push(reader);
      let entries;
      try {
        entries = await reader.getEntries();
      } catch {
        throw new Error(`“${file.name}” doesn’t look like a zip file. Choose the .zip Google sent you, or the .json file inside it.`);
      }
      const before = sources.length;
      for (const entry of entries) {
        if (entry.directory || !isLocationPath(entry.filename)) continue;
        sources.push({
          name: entry.filename.split('/').pop() ?? entry.filename,
          size: entry.uncompressedSize,
          chunks: (onBytes) => {
            const pipe = new TransformStream<Uint8Array, Uint8Array>();
            // getData writes into the pipe while we read from the other end.
            const done = entry.getData!(pipe.writable);
            done.catch(() => {});
            return textChunks(pipe.readable, onBytes);
          },
        });
      }
      if (sources.length === before && entries.some((e) => /^takeout\//i.test(e.filename))) {
        // A Takeout with no history. Its small Timeline settings file says which phones hold it.
        const settings = entries.find((e) => !e.directory && /timeline\/settings\.json$/i.test(e.filename) && e.uncompressedSize < 1 << 20);
        hint ??= takeoutHint(settings && 'getData' in settings ? await settings.getData(new TextWriter()).catch(() => null) : null);
      }
    }
  }

  return {
    sources,
    hint,
    close: async () => {
      await Promise.all(readers.map((r) => r.close()));
    },
  };
}

/** A source made from a string, for the sample and the tests. */
export function stringSource(name: string, text: string, chunkSize = 1 << 16): Source {
  return {
    name,
    size: text.length,
    async *chunks(onBytes) {
      for (let i = 0; i < text.length; i += chunkSize) {
        yield text.slice(i, i + chunkSize);
        onBytes(Math.min(text.length, i + chunkSize));
      }
    },
  };
}

async function* textChunks(stream: ReadableStream<Uint8Array>, onBytes: (read: number) => void): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      onBytes(read);
      const text = decoder.decode(value, { stream: true });
      if (text) yield text;
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}
