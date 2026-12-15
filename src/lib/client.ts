import type { FromWorker, HistoryInput, Summary } from './types';

/** Talks to the reading worker. A fresh worker per file, so "start over" drops everything. */
export class History {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

  load(input: HistoryInput, onProgress?: (done: number, total: number, label: string) => void): Promise<Summary> {
    return new Promise((resolve, reject) => {
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'progress') onProgress?.(m.done, m.total, m.label);
        else if (m.type === 'loaded') resolve(m.summary);
        else reject(new Error(m.message));
      };
      this.worker.onerror = (e) => reject(new Error(e.message || 'The file reader stopped unexpectedly.'));
      this.worker.postMessage({ type: 'load', input });
    });
  }

  dispose() {
    this.worker.terminate();
  }
}
