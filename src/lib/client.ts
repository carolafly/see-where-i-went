import type { FromWorker, HistoryInput, LocationHistory, Summary } from './types';

export interface Loaded {
  summary: Summary;
  history: LocationHistory;
  sample: boolean;
}

/** Reads a file in a worker. One worker per read, closed when the read ends. */
export class Reader {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

  load(input: HistoryInput, onProgress?: (done: number, total: number, label: string) => void): Promise<Loaded> {
    return new Promise<Loaded>((resolve, reject) => {
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'progress') onProgress?.(m.done, m.total, m.label);
        else if (m.type === 'loaded') resolve({ summary: m.summary, history: m.history, sample: m.sample });
        else reject(new Error(m.message));
      };
      this.worker.onerror = (e) => reject(new Error(e.message || 'The file reader stopped unexpectedly.'));
      this.worker.postMessage({ type: 'load', input });
    }).finally(() => this.dispose());
  }

  dispose() {
    this.worker.terminate();
  }
}
