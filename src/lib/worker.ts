/// <reference lib="webworker" />
import { parseSources } from './parse';
import { openSources, stringSource, type OpenedSources } from './parse/source';
import { completeHistory } from './parse/stays';
import { buildStory, toAndroid } from './sample';
import { summarise } from './summary';
import type { FromWorker, ToWorker } from './types';

/*
 * All reading happens here, off the main thread, in this browser tab. The
 * worker never makes a network request (and the site's Content-Security-Policy
 * would block one if it tried). The finished history goes to the page, which
 * keeps it in memory only: it is gone when the tab closes or the person starts over.
 */

const post = (msg: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type !== 'load') return;
  let opened: OpenedSources | null = null;
  try {
    opened =
      msg.input.kind === 'sample'
        ? { sources: [stringSource('Sample Timeline.json', toAndroid(buildStory()))], close: async () => {} }
        : await openSources(msg.input.files);
    if (!opened.sources.length) {
      throw new Error(opened.hint ?? 'There’s no location history in that. Choose Timeline.json or location-history.json from your phone, or Records.json from a Takeout made before 2024.');
    }
    const history = completeHistory(await parseSources(opened.sources, (done, total, label) => post({ type: 'progress', done, total, label })));
    const summary = summarise(history);
    if (!summary.range) {
      throw new Error('That file has no locations in it. Choose Timeline.json, location-history.json or Records.json.');
    }
    // The point columns move to the page rather than being copied; this worker is done with them.
    const { t, lat, lon } = history.points;
    post({ type: 'loaded', summary, history, sample: msg.input.kind === 'sample' }, [t.buffer, lat.buffer, lon.buffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  } finally {
    await opened?.close();
  }
};
