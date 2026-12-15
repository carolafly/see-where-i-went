/// <reference lib="webworker" />
import { parseSources } from './parse';
import { openSources, stringSource, type OpenedSources } from './parse/source';
import { buildStory, toAndroid } from './sample';
import { summarise } from './summary';
import type { FromWorker, LocationHistory, ToWorker } from './types';

/*
 * All reading happens here, off the main thread, in this browser tab. The
 * worker never makes a network request (and the site's Content-Security-Policy
 * would block one if it tried). The history lives only in this worker's memory
 * and is gone when the tab closes or the person starts over.
 */

let history: LocationHistory | null = null;

const post = (msg: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type !== 'load') return;
  history = null;
  let opened: OpenedSources | null = null;
  try {
    opened =
      msg.input.kind === 'sample'
        ? { sources: [stringSource('Sample Timeline.json', toAndroid(buildStory()))], close: async () => {} }
        : await openSources(msg.input.files);
    if (!opened.sources.length) {
      throw new Error('There’s no location history in that. Choose Timeline.json, location-history.json, Records.json, or the Takeout zip that holds them.');
    }
    history = await parseSources(opened.sources, (done, total, label) => post({ type: 'progress', done, total, label }));
    const summary = summarise(history);
    if (!summary.range) {
      history = null;
      throw new Error('That file has no locations in it. Choose Timeline.json, location-history.json or Records.json.');
    }
    post({ type: 'loaded', summary });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  } finally {
    await opened?.close();
  }
};
