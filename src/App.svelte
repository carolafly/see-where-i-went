<script lang="ts">
  import { onMount } from 'svelte';
  import Atlas from './components/Atlas.svelte';
  import HeroMap from './components/HeroMap.svelte';
  import { Reader, type Loaded } from './lib/client';
  import { filesFromDataTransfer, usable } from './lib/drop';
  import type { HistoryInput } from './lib/types';

  type Phase =
    | { name: 'idle' }
    | { name: 'loading'; done: number; total: number; label: string }
    | { name: 'loaded'; loaded: Loaded }
    | { name: 'error'; message: string };

  // Raw state: the history can hold millions of positions, which must not be wrapped for reactivity.
  let phase = $state.raw<Phase>({ name: 'idle' });
  let theme = $state<'furrow' | 'midnight'>('furrow');
  let dragging = $state(false);
  let reader: Reader | null = null;

  $effect(() => {
    document.documentElement.dataset.theme = theme;
  });

  const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`;

  async function read(input: HistoryInput) {
    reader?.dispose();
    const mine = (reader = new Reader());
    phase = { name: 'loading', done: 0, total: 0, label: input.kind === 'sample' ? 'the sample' : 'your file' };
    try {
      const loaded = await mine.load(input, (done, total, label) => {
        if (reader === mine) phase = { name: 'loading', done, total, label };
      });
      if (reader === mine) phase = { name: 'loaded', loaded };
    } catch (err) {
      if (reader === mine) phase = { name: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  }

  function startOver() {
    reader?.dispose();
    reader = null;
    phase = { name: 'idle' };
    if (location.hash === '#demo') replaceHash('#');
    window.scrollTo(0, 0);
  }
  const replaceHash = (hash: string) => window.history.replaceState(null, '', hash === '#' ? location.pathname : hash);

  function onPick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = usable([...(input.files ?? [])]);
    input.value = '';
    if (files.length) read({ kind: 'files', files });
  }

  async function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    if (!e.dataTransfer) return;
    const files = await filesFromDataTransfer(e.dataTransfer);
    if (files.length) read({ kind: 'files', files });
    else phase = { name: 'error', message: 'That isn’t a .json or .zip file. Choose Timeline.json, location-history.json, Records.json or a Takeout zip.' };
  }

  function trySample(e: MouseEvent) {
    e.preventDefault();
    replaceHash('#demo');
    read({ kind: 'sample' });
  }

  onMount(() => {
    if (location.hash === '#demo') read({ kind: 'sample' });
    return () => reader?.dispose();
  });

  const percent = $derived(phase.name === 'loading' && phase.total ? Math.min(100, Math.round((phase.done / phase.total) * 100)) : 0);
</script>

<svelte:window
  ondragover={(e) => { e.preventDefault(); dragging = true; }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false; }}
  ondrop={onDrop}
/>

{#if phase.name === 'loaded'}
  {#key phase.loaded}
    <Atlas loaded={phase.loaded} bind:theme onclose={startOver} />
  {/key}
{:else}
<header class="top">
  <div class="bar">
    <a class="wordmark" href="./" aria-label="See Where I Went, home">See Where I Went</a>
    <div class="bar-end">
      <nav aria-label="Main">
        <a href="#how">Getting your file</a>
        <a href="#privacy">Privacy</a>
        <a href="https://github.com/carolafly/see-where-i-went">Code</a>
      </nav>
      <div class="segs" role="group" aria-label="Colour theme">
        <button type="button" class="seg" aria-pressed={theme === 'furrow'} onclick={() => (theme = 'furrow')}>Light</button>
        <button type="button" class="seg" aria-pressed={theme === 'midnight'} onclick={() => (theme = 'midnight')}>Dark</button>
      </div>
    </div>
  </div>
</header>

<main id="top">
  <section class="hero">
    <div class="hero-text">
      <h1>Every place you went, on one map.</h1>
      <p class="lead">Drop in your Google location history and see your years.</p>

      <div class="entry file-card" class:dragging aria-live="polite">
        {#if phase.name === 'loading'}
          <div class="entry-head">Reading</div>
          <div class="entry-body">
            <span class="strong">Reading {phase.label}</span>
            <div class="progress" role="progressbar" aria-label="Reading the file" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <span style:width="{percent}%"></span>
            </div>
            <span class="note num">{percent}%{phase.total ? `, ${mb(phase.done)} of ${mb(phase.total)}` : ''}</span>
          </div>
        {:else}
          <div class="entry-head">{phase.name === 'error' ? 'That didn’t work' : 'Your file'}</div>
          <div class="entry-body">
            {#if phase.name === 'error'}
              <p class="error">{phase.message}</p>
            {:else}
              <div>
                <span class="strong">{dragging ? 'Drop it to read it' : 'Drop it anywhere on this page'}</span>
                <span class="note">Timeline.json, location-history.json, Records.json or a Takeout zip</span>
              </div>
            {/if}
            <div class="actions">
              <label class="btn btn-primary">{phase.name === 'error' ? 'Choose another file' : 'Choose a file'}<input class="vh" type="file" name="history" accept=".json,.zip" multiple onchange={onPick} /></label>
              <a class="btn" href="#demo" onclick={trySample}>Try the sample</a>
            </div>
          </div>
        {/if}
      </div>
    </div>

    <HeroMap />
  </section>

  <section id="how" class="how">
    <h2>Getting your file</h2>
    <ol>
      <li>
        <h3>Android</h3>
        <div><span class="num file">Timeline.json</span><span class="note">Phone Settings, Location, Location services, Timeline, then Export Timeline data.</span></div>
      </li>
      <li>
        <h3>iPhone</h3>
        <div><span class="num file">location-history.json</span><span class="note">In Google Maps: your picture, Settings, Location & Privacy, then Export Timeline data.</span></div>
      </li>
      <li>
        <h3>Google Takeout</h3>
        <div><span class="num file">Records.json or the zip</span><span class="note">An export from before 2024 works as it is.</span></div>
      </li>
    </ol>
  </section>

  <section id="privacy" class="privacy">
    <div class="sheet">
      <h2>Your file is read on this device and sent nowhere.</h2>
      <ul>
        <li>No server, account, cookie or analytics, and the page is locked so it can’t send anything anywhere.</li>
        <li>The world map and town names ship with the page, so looking around tells no one where.</li>
        <li>Your home stays hidden until you show it, and is always hidden on the poster.</li>
      </ul>
    </div>
  </section>
</main>

<footer class="foot">
  <span class="wordmark">See Where I Went</span>
  <span>Not affiliated with Google.</span>
</footer>
{/if}

<style>
  .top { border-bottom: 1px solid var(--color-ink); }
  .bar, .hero, .how, .privacy, .foot { max-width: var(--container); margin-inline: auto; padding-inline: var(--gutter); }
  .bar { min-height: 72px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-md); }
  .bar-end { display: flex; flex-wrap: wrap; gap: var(--space-lg); align-items: center; }
  nav { display: flex; gap: var(--space-lg); font-size: var(--text-sm); }
  .wordmark { font-family: var(--font-display); font-weight: 600; letter-spacing: -0.035em; font-size: var(--text-xl); text-decoration: none; color: var(--color-ink); }

  .hero { padding-top: var(--space-2xl); display: flex; flex-wrap: wrap; gap: var(--space-2xl); align-items: center; }
  .hero-text { flex: 1 1 560px; min-width: 0; display: flex; flex-direction: column; gap: var(--space-lg); }
  h1 { font-size: var(--text-display); max-width: 12ch; }
  .lead { font-size: var(--text-lead); line-height: 1.45; color: var(--color-muted); max-width: 34ch; }

  .file-card { margin-top: var(--space-xs); transition: box-shadow var(--dur-short) var(--ease-out); }
  .file-card.dragging { box-shadow: 0 0 0 3px var(--color-accent), var(--shadow-lift); }
  .strong { display: block; font-weight: 500; }
  .note { display: block; font-size: var(--text-sm); color: var(--color-muted); }
  .error { color: var(--color-ink); border: 1px solid var(--color-error); border-radius: var(--radius-key); padding: var(--space-sm); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--space-sm); align-items: center; }
  .progress { height: 6px; border-radius: 3px; background: var(--color-paper-3); overflow: hidden; }
  .progress span { display: block; height: 100%; background: var(--color-accent); }

  .how { margin-top: 144px; display: flex; flex-wrap: wrap; gap: var(--space-2xl); }
  .how h2 { flex: 1 1 300px; font-size: var(--text-section); }
  .how ol { flex: 2 1 600px; min-width: 0; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--color-ink); }
  .how li { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--space-xs) var(--space-lg); padding: var(--space-lg) 0; border-bottom: 1px solid var(--color-rule); }
  .how h3 { font-size: var(--text-2xl); }
  .how li div { display: flex; flex-direction: column; }
  .file { font-size: var(--text-sm); }

  .privacy { margin-top: 144px; }
  .sheet { background: var(--color-sheet); border-radius: 3px; box-shadow: 0 0 0 1px var(--color-rule-2), var(--shadow-lift); padding: var(--space-3xl) var(--space-2xl); display: flex; flex-direction: column; gap: var(--space-2xl); }
  .sheet h2 { font-size: var(--text-section); max-width: 18ch; }
  .sheet ul { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--space-xl); color: var(--color-ink-2); }
  .sheet li { border-top: 1px solid var(--color-ink); padding-top: var(--space-md); }

  .foot { margin-top: var(--space-3xl); padding-block: var(--space-xl); border-top: 1px solid var(--color-rule); display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-md); font-size: var(--text-sm); color: var(--color-muted); }
  .foot .wordmark { font-size: var(--text-lg); }

  @media (max-width: 40rem) {
    .sheet { padding: var(--space-xl) var(--space-lg); }
    .how, .privacy { margin-top: var(--space-3xl); }
  }
</style>
