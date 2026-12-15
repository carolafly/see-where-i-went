<script lang="ts">
  import type { Range } from '../lib/atlas';

  let {
    range,
    time = $bindable(),
    playing = $bindable(false),
    status,
  }: { range: Range; time: number; playing?: boolean; status: string } = $props();

  const HOUR = 3_600_000;
  const SPEEDS: [string, number][] = [
    ['Slow', 2 * HOUR],
    ['Steady', 24 * HOUR],
    ['Fast', 7 * 24 * HOUR],
  ];
  /** Replay time that passes in one real second. */
  let speed = $state(24 * HOUR);

  const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  $effect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const next = time + ((now - last) / 1000) * speed;
      last = now;
      if (next >= range.end) {
        time = range.end;
        playing = false;
        return;
      }
      time = next;
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  });

  function toggle() {
    if (!playing && time >= range.end) time = range.start;
    playing = !playing;
  }
</script>

<div class="replay">
  <button type="button" class="icon-btn" aria-label={playing ? 'Pause the replay' : 'Play the replay'} onclick={toggle}>
    {#if playing}
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2.5v9M10 2.5v9" /></svg>
    {:else}
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path class="solid" d="M4 2.5l8 4.5-8 4.5z" /></svg>
    {/if}
  </button>
  <div class="now">
    <span class="num stamp">{when.format(time)}</span>
    <span class="status">{status}</span>
  </div>
  <label class="scrub">
    <span class="vh">Moment in the replay</span>
    <input
      type="range"
      name="replay-time"
      min={range.start}
      max={range.end}
      step={60_000}
      value={time}
      aria-valuetext={when.format(time)}
      oninput={(e) => { playing = false; time = +e.currentTarget.value; }}
    />
  </label>
  <div class="segs" role="group" aria-label="Replay speed">
    {#each SPEEDS as [name, v] (name)}
      <button type="button" class="seg" aria-pressed={speed === v} onclick={() => (speed = v)}>{name}</button>
    {/each}
  </div>
</div>

<style>
  .replay {
    position: absolute; left: var(--space-md); right: var(--space-md); bottom: var(--space-md);
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-sm) var(--space-md); padding: var(--space-xs) var(--space-sm);
    background: var(--color-paper-2); border-radius: var(--radius-entry); box-shadow: 0 0 0 1px var(--color-ink), var(--shadow-lift); cursor: default;
  }
  .now { display: flex; flex-direction: column; min-width: 190px; }
  .stamp { font-size: var(--text-md); font-weight: 500; }
  .status { font-size: var(--text-sm); color: var(--color-muted); }
  .scrub { flex: 1 1 160px; min-width: 0; display: flex; }
  .scrub input { width: 100%; accent-color: var(--color-accent); cursor: pointer; }
  .solid { fill: currentColor; stroke: none; }
</style>
