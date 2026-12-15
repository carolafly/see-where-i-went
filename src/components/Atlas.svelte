<script lang="ts">
  import { onMount } from 'svelte';
  import AtlasMap from './AtlasMap.svelte';
  import Timeline from './Timeline.svelte';
  import { binHistory, countIn, prepare, yearRange, type Range } from '../lib/atlas';
  import type { Loaded } from '../lib/client';
  import { count, formatDistance, formatRange } from '../lib/format';
  import type { MapMode } from '../lib/map/layers';
  import type { Format } from '../lib/types';

  let { loaded, theme = $bindable(), onclose }: { loaded: Loaded; theme: 'furrow' | 'midnight'; onclose: () => void } = $props();

  const FORMAT_NAMES: Record<Format, string> = {
    records: 'Takeout Records.json',
    semantic: 'Takeout Semantic Location History',
    android: 'Android Timeline.json',
    ios: 'iPhone location-history.json',
  };

  // Worked out once per history (the page remounts this screen for a new file).
  const full = $derived(loaded.summary.range!);
  const data = $derived(prepare(loaded.history, full));
  const bins = $derived(binHistory(data));
  const years = $derived(loaded.summary.years);

  let selection = $state<Range | null>(null);
  let mode = $state<MapMode>('contours');
  const range = $derived(selection ?? full);
  const totals = $derived(countIn(data, range));

  /** The year a selection covers exactly, if it does. */
  const pickedYear = $derived(selection ? years.find((y) => { const r = yearRange(y); return r.start === selection!.start && r.end === selection!.end; }) ?? null : null);

  let heading: HTMLHeadingElement;
  onMount(() => heading.focus({ preventScroll: true }));
</script>

<div class="atlas">
  <header class="top">
    <span class="wordmark">See Where I Went</span>
    <div class="controls">
      {#if years.length > 1 && years.length <= 8}
        <div class="segs" role="group" aria-label="Year">
          <button type="button" class="seg" aria-pressed={selection === null} onclick={() => (selection = null)}>All</button>
          {#each years as y (y)}
            <button type="button" class="seg num" aria-pressed={pickedYear === y} onclick={() => (selection = yearRange(y))}>{y}</button>
          {/each}
        </div>
      {:else if years.length > 8}
        <label class="year-select">
          <span class="vh">Year</span>
          <select name="year" value={pickedYear ?? ''} onchange={(e) => { const v = e.currentTarget.value; selection = v ? yearRange(+v) : null; }}>
            <option value="">All years</option>
            {#each years as y (y)}<option value={y}>{y}</option>{/each}
          </select>
        </label>
      {/if}
      <div class="segs" role="group" aria-label="Colour theme">
        <button type="button" class="seg" aria-pressed={theme === 'furrow'} onclick={() => (theme = 'furrow')}>Light</button>
        <button type="button" class="seg" aria-pressed={theme === 'midnight'} onclick={() => (theme = 'midnight')}>Dark</button>
      </div>
    </div>
    <button type="button" class="icon-btn" aria-label="Close and clear your data" onclick={onclose}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
    </button>
  </header>

  <div class="body">
    <main>
      <AtlasMap {data} {range} bind:mode {theme} sample={loaded.sample} />
      <Timeline {bins} {selection} onselect={(r) => (selection = r)} />
    </main>

    <aside>
      <h1 bind:this={heading} tabindex="-1">{formatRange(range)}</h1>
      <dl class="figures">
        <div><dt>days recorded</dt><dd>{count.format(totals.days)}</dd></div>
        <div><dt>stays</dt><dd>{count.format(totals.stays)}</dd></div>
        <div><dt>journeys</dt><dd>{count.format(totals.journeys)}</dd></div>
        <div><dt>travelled</dt><dd>{formatDistance(totals.metres)}</dd></div>
      </dl>
      <p class="note">
        {count.format(totals.points)} recorded positions, read from {loaded.summary.formats.map((f) => FORMAT_NAMES[f]).join(' and ')}.
        {#if loaded.history.visits.some((v) => v.derived)}Stays and journeys were worked out from the positions.{/if}
      </p>
      <div class="privacy">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
        <p>Read on this device. Nothing is uploaded, and closing the tab clears it.</p>
      </div>
      <button type="button" class="btn" onclick={onclose}>Start over</button>
    </aside>
  </div>
</div>

<style>
  .atlas { height: 100dvh; display: flex; flex-direction: column; }
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-md); padding: var(--space-sm) var(--space-lg); border-bottom: 1px solid var(--color-ink); }
  .wordmark { font-family: var(--font-display); font-weight: 600; letter-spacing: -0.035em; font-size: var(--text-xl); margin-right: auto; }
  .controls { display: flex; flex-wrap: wrap; gap: var(--space-md); align-items: center; }
  .year-select select {
    height: 40px; padding: 0 var(--space-sm); border-radius: var(--radius-key); border: 1px solid var(--color-rule-2); background: var(--color-paper-2); color: var(--color-ink);
    font: inherit; font-size: var(--text-sm); cursor: pointer;
  }
  .year-select select:hover { background: var(--color-paper-3); }

  .body { flex: 1; min-height: 0; display: flex; }
  main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  aside { width: 340px; flex: none; border-left: 1px solid var(--color-ink); padding: var(--space-lg); display: flex; flex-direction: column; gap: var(--space-lg); overflow-y: auto; }
  h1 { font-size: var(--text-2xl); overflow-wrap: break-word; min-width: 0; text-wrap: balance; }
  h1:focus { outline: none; }
  .figures { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--color-ink); }
  .figures div { padding: var(--space-sm) 0; border-bottom: 1px solid var(--color-rule); display: flex; flex-direction: column-reverse; gap: 2px; }
  .figures dd { margin: 0; font-size: var(--text-xl); font-weight: 500; line-height: 1.15; font-variant-numeric: tabular-nums; }
  .figures dt { font-size: var(--text-sm); color: var(--color-muted); }
  .note { font-size: var(--text-sm); color: var(--color-muted); }
  .privacy { display: flex; gap: var(--space-sm); padding-top: var(--space-md); border-top: 1px solid var(--color-rule); font-size: var(--text-sm); color: var(--color-muted); }
  .privacy svg { flex: none; margin-top: 4px; }
  .privacy rect, .privacy path { stroke: currentColor; stroke-width: 1.3; fill: none; }
  aside .btn { align-self: flex-start; }

  @media (max-width: 60rem) {
    .atlas { height: auto; }
    .body { flex-direction: column; }
    main :global(.map) { min-height: 62vh; }
    aside { width: auto; border-left: 0; border-top: 1px solid var(--color-ink); }
  }
</style>
