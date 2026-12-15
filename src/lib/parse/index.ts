import type { LocationHistory } from '../types';
import { HistoryBuilder } from './formats';
import { scanText } from './scan';
import type { Source } from './source';

export type Progress = (done: number, total: number, label: string) => void;

/** Reads every source into one location history. Progress is in bytes across all sources. */
export async function parseSources(sources: Source[], onProgress?: Progress): Promise<LocationHistory> {
  const builder = new HistoryBuilder();
  const total = sources.reduce((sum, s) => sum + s.size, 0);
  let before = 0;
  for (const source of sources) {
    try {
      await scanText(
        source.chunks((read) => onProgress?.(before + read, total, source.name)),
        (key, value) => builder.add(key, value),
      );
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`Couldn’t read “${source.name}”: ${why}`);
    }
    before += source.size;
  }
  onProgress?.(total, total, 'Sorting');
  return builder.finish();
}
