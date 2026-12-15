<script lang="ts">
  import type { Bins, Range } from '../lib/atlas';
  import { formatDay, formatMonth, formatRange, year } from '../lib/format';

  let { bins, selection, onselect }: { bins: Bins; selection: Range | null; onselect: (r: Range | null) => void } = $props();

  const n = $derived(bins.counts.length);
  const max = $derived(Math.max(1, ...bins.counts));
  const UNIT = { day: 'day', week: 'week', month: 'month' } as const;

  /** The bar a time falls in. */
  function binOf(time: number): number {
    let i = 0;
    while (i < n - 1 && bins.edges[i + 1] <= time) i++;
    return i;
  }
  const rangeOf = (a: number, b: number): Range => ({ start: bins.edges[Math.min(a, b)], end: bins.edges[Math.max(a, b) + 1] - 1 });

  // While dragging, the selection follows the pointer; it is applied on release.
  let drag = $state<[number, number] | null>(null);
  const shown = $derived<[number, number] | null>(drag ? [Math.min(...drag), Math.max(...drag)] : selection ? [binOf(selection.start), binOf(selection.end)] : null);

  let chart: HTMLDivElement;
  let chartWidth = $state(800);
  function barAt(e: PointerEvent): number {
    const r = chart.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
  }
  function down(e: PointerEvent) {
    chart.setPointerCapture(e.pointerId);
    const i = barAt(e);
    drag = [i, i];
  }
  function move(e: PointerEvent) {
    if (drag) drag = [drag[0], barAt(e)];
  }
  function up() {
    if (!drag) return;
    const [a, b] = drag;
    drag = null;
    onselect(a === 0 && b === n - 1 ? null : rangeOf(a, b));
  }

  /** Arrow keys on a handle move that edge by one bar; Home and End jump to the ends. */
  function nudge(edge: 0 | 1, e: KeyboardEvent) {
    const cur = shown ?? [0, n - 1];
    const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 }[e.key];
    let next: [number, number] | null = null;
    if (delta !== undefined) {
      next = [...cur] as [number, number];
      next[edge] = Math.max(0, Math.min(n - 1, next[edge] + delta));
    } else if (e.key === 'Home' || e.key === 'End') {
      next = [...cur] as [number, number];
      next[edge] = e.key === 'Home' ? 0 : n - 1;
    }
    if (!next) return;
    e.preventDefault();
    if (next[0] > next[1]) next = edge === 0 ? [next[1], next[1]] : [next[0], next[0]];
    onselect(next[0] === 0 && next[1] === n - 1 ? null : rangeOf(next[0], next[1]));
  }

  /** Month labels for a year or two, years beyond that; a new year always gets its label first. */
  const ticks = $derived.by(() => {
    const span = bins.edges[n] - bins.edges[0];
    const byYear = bins.unit === 'month' || span > 2.2 * 365 * 86_400_000;
    const multiYear = year(bins.edges[0]) !== year(bins.edges[n] - 1);
    const years: { at: number; label: string }[] = [];
    const months: { at: number; label: string }[] = [];
    for (let i = 0; i < n; i++) {
      const t = bins.edges[i];
      const prev = i ? bins.edges[i - 1] : NaN;
      const at = (i / n) * 100;
      if (year(t) !== year(prev) && (byYear || (multiYear && i > 0))) years.push({ at, label: String(year(t)) });
      else if (!byYear && new Date(t).getUTCMonth() !== new Date(prev).getUTCMonth()) months.push({ at, label: formatMonth(t) });
    }
    // Months fill in wherever they keep clear of the labels already placed (about 44 px apart).
    const gap = Math.max(6, (44 / Math.max(1, chartWidth)) * 100);
    const out = [...years];
    for (const m of months) if (out.every((o) => Math.abs(o.at - m.at) >= gap)) out.push(m);
    return out.sort((x, y) => x.at - y.at);
  });

  const caption = $derived(`Points per ${UNIT[bins.unit]}`);
</script>

<section class="timeline" aria-label="Timeline">
  <div class="head">
    <span class="muted">{caption}</span>
    {#if shown}
      <span class="picked">
        <span class="swatch" aria-hidden="true"></span>
        <span class="num">{formatRange(rangeOf(shown[0], shown[1]))}</span>
        {#if !drag}<button type="button" class="link" onclick={() => onselect(null)}>Show all</button>{/if}
      </span>
    {:else}
      <span class="muted">Drag across the bars to pick a stretch of time</span>
    {/if}
  </div>

  <div class="chart" bind:this={chart} bind:clientWidth={chartWidth} role="presentation" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    {#each bins.counts as c, i (i)}
      <span class="bar" class:on={!shown || (i >= shown[0] && i <= shown[1])} style:height="{c ? Math.max(4, (c / max) * 100) : 0}%"></span>
    {/each}
    {#if shown}
      {#each [0, 1] as edge (edge)}
        {@const i = shown[edge as 0 | 1]}
        <span
          class="handle"
          style:left="{((edge ? i + 1 : i) / n) * 100}%"
          role="slider"
          tabindex="0"
          aria-label={edge ? 'End of the time range' : 'Start of the time range'}
          aria-valuemin={0}
          aria-valuemax={n - 1}
          aria-valuenow={i}
          aria-valuetext={formatDay(edge ? bins.edges[i + 1] - 1 : bins.edges[i])}
          onkeydown={(e) => nudge(edge as 0 | 1, e)}
          onpointerdown={(e) => e.stopPropagation()}
        ></span>
      {/each}
    {/if}
  </div>

  <div class="ticks" aria-hidden="true">
    {#each ticks as t (t.at)}<span style:left="{t.at}%">{t.label}</span>{/each}
  </div>
</section>

<style>
  .timeline { padding: var(--space-md) var(--space-lg) var(--space-lg); border-top: 1px solid var(--color-ink); display: flex; flex-direction: column; gap: var(--space-sm); }
  .head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: var(--space-xs) var(--space-md); font-size: var(--text-sm); min-height: 28px; align-items: center; }
  .muted { color: var(--color-muted); }
  .picked { display: inline-flex; gap: var(--space-xs); align-items: center; font-weight: 500; }
  .swatch { width: 10px; height: 10px; background: var(--color-accent); border: 1px solid var(--color-ink); }
  .link { border: 0; background: none; padding: var(--space-2xs); font-size: var(--text-sm); color: var(--color-ink); text-decoration: underline; text-decoration-color: var(--color-accent); text-underline-offset: 0.18em; cursor: pointer; }
  .link:hover { text-decoration-thickness: 2px; }
  .link:active { color: var(--color-muted); }

  .chart { position: relative; display: flex; align-items: flex-end; gap: 1px; height: 72px; cursor: crosshair; touch-action: none; user-select: none; }
  .bar { flex: 1; min-width: 0; background: var(--color-bar); }
  .bar.on { background: var(--color-accent); }
  .handle { position: absolute; top: -4px; bottom: -4px; width: 16px; margin-left: -8px; cursor: ew-resize; }
  .handle::after { content: ""; position: absolute; left: 7px; top: 0; bottom: 0; width: 2px; background: var(--color-ink); }
  .handle:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 0; }

  .ticks { position: relative; height: 1.2em; font-size: var(--text-xs); color: var(--color-muted); }
  .ticks span { position: absolute; top: 0; white-space: nowrap; }
</style>
