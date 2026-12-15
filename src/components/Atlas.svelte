<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import AtlasMap from './AtlasMap.svelte';
  import ReplayBar from './ReplayBar.svelte';
  import Timeline from './Timeline.svelte';
  import { binHistory, countIn, prepare, yearRange, type Range } from '../lib/atlas';
  import { countryName, loadGazetteer, type City, type Gazetteer } from '../lib/cities';
  import type { Loaded } from '../lib/client';
  import { count, formatCoords, formatDay, formatDistance, formatRange, numberWord, plural } from '../lib/format';
  import { buildGeo, insightsFor, nameTowns } from '../lib/insights';
  import type { Label, MapMode, Overlay } from '../lib/map/layers';
  import { worldX, worldY } from '../lib/map/mercator';
  import { hideZones } from '../lib/map/privacy';
  import { fileName, positionsCsv, save, staysGeoJson } from '../lib/export';
  import { narrow, tripTowns, type Where } from '../lib/where';
  import { mapLinks, spotAt } from '../lib/spot';
  import { loadHoods, nearestHood, type Hoods } from '../lib/hoods';
  import { buildTrack, movingWord, positionAt, toLatLon, whatAt, type Track } from '../lib/replay';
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

  const years = $derived(loaded.summary.years);
  // Places and homes come first, without the town list, so home is hidden from the first frame.
  const geo = $derived(buildGeo(loaded.history.visits));
  const zones = $derived(hideZones(geo.homes.map((id) => geo.places.places[id])));

  // The town list loads after the map; until then the panel says so.
  let gaz = $state.raw<Gazetteer | null>(null);
  let townsFailed = $state(false);
  const towns = $derived(gaz ? nameTowns(geo, gaz) : null);

  // ---- Narrowing to a place ------------------------------------------------------------
  // Everything below the map works on `view`: the whole history, or only what happened in one place.
  let where = $state.raw<Where | null>(null);
  const ends = $derived(gaz ? tripTowns(loaded.history.trips, gaz) : null);
  const shown = $derived(where && towns && ends ? narrow(loaded.history, geo, towns, ends, where) : null);
  const history = $derived(shown?.history ?? loaded.history);
  const view = $derived(shown ? prepare(shown.history, full) : data);
  const viewGeo = $derived(shown?.geo ?? geo);
  const bins = $derived(binHistory(view));
  const whereName = (w: Where) => w.city?.name ?? countryName(w.country);

  async function goTo(next: Where | null) {
    where = next;
    await tick();
    atlasMap?.fit();
    heading?.focus({ preventScroll: true });
    // The lists above may have changed length: bring the top of the panel back into view.
    (aside?.firstElementChild as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  }

  let selection = $state<Range | null>(null);
  let mode = $state<MapMode>('contours');
  let showHome = $state(false);
  const range = $derived(selection ?? full);
  const totals = $derived(countIn(view, range));
  const facts = $derived(gaz && towns ? insightsFor(view, viewGeo, towns, gaz, range) : null);

  const labels = $derived.by((): Label[] => {
    const out: Label[] = (facts?.top ?? []).map((t) => ({ x: worldX(t.city.lon), y: worldY(t.city.lat), text: t.city.name }));
    if (showHome && facts?.home) out.unshift({ x: worldX(facts.home.lon), y: worldY(facts.home.lat), text: 'Home' });
    return out;
  });
  const overlay = $derived<Overlay>({ zones: showHome ? [] : zones, labels });

  /** "2024, across four countries" or "2024, in Portugal". */
  const title = $derived.by(() => {
    const when = formatRange(range);
    if (where) return `${when}, in ${whereName(where)}`;
    if (!facts || !facts.countries.length) return when;
    if (facts.countries.length === 1) return `${when}, in ${countryName(facts.countries[0])}`;
    return `${when}, across ${numberWord(facts.countries.length)} countries`;
  });

  // ---- Replay ---------------------------------------------------------------------------
  let replayTime = $state(0);
  let playing = $state(false);
  let trackCache: Track | null = null;
  // The track is built the first time Replay is opened.
  const track = $derived(mode === 'replay' ? (trackCache ??= buildTrack(data)) : null);
  const replay = $derived(track ? { track, time: replayTime } : null);
  $effect(() => {
    const r = range;
    untrack(() => {
      if (replayTime < r.start || replayTime > r.end) replayTime = r.start;
    });
  });
  $effect(() => {
    if (mode !== 'replay') untrack(() => (playing = false));
  });

  /** What you were doing at the replay's moment, in plain words. */
  const replayStatus = $derived.by(() => {
    if (!track) return '';
    const { visit, trip } = whatAt(data, replayTime);
    if (visit !== undefined) {
      const pid = geo.places.placeOf[visit];
      if (geo.homes.includes(pid)) return 'At home';
      const town = towns?.[pid];
      return town ? `Staying in ${town.name}` : 'Staying put';
    }
    const here = positionAt(track, replayTime);
    if (!here) return 'Before your records start';
    if (!showHome && zones.some((z) => (here.x - z.x) ** 2 + (here.y - z.y) ** 2 < z.r * z.r)) return 'Near home';
    const town = gaz ? gaz.nearest(toLatLon(here), 60) : null;
    const doing = trip !== undefined ? movingWord(data.trips[trip].mode) : 'Last seen';
    return town ? `${doing} near ${town.name}` : doing;
  });

  // ---- Downloads ------------------------------------------------------------------------
  let atlasMap: AtlasMap;
  let making = $state(false);
  let saveError = $state('');

  async function downloadPoster() {
    making = true;
    saveError = '';
    try {
      const top = (facts?.top ?? []).map((t) => ({ x: worldX(t.city.lon), y: worldY(t.city.lat), text: t.city.name }));
      const figures: [string, string][] = [
        [facts ? count.format(facts.countries.length) : '–', facts?.countries.length === 1 ? 'country' : 'countries'],
        [facts ? count.format(facts.cities) : '–', 'cities and towns'],
        [formatDistance(totals.metres), 'travelled'],
        [facts ? count.format(facts.nightsAway) : '–', 'nights away'],
      ];
      const credit = `Made with See Where I Went.${zones.length ? ' Home is hidden.' : ''} Map: Natural Earth. Places: GeoNames.`;
      // A poster is for showing, so home is hidden on it whatever the switch says.
      const blob = await atlasMap.poster(zones, top, { title, figures, credit });
      save(blob, fileName(range, 'png'));
    } catch {
      saveError = 'The poster couldn’t be made. Try a shorter stretch of time.';
    } finally {
      making = false;
    }
  }

  let savingCsv = $state(false);
  async function downloadCsv() {
    // A big file takes a few seconds to write: show that first, then do it.
    savingCsv = true;
    await new Promise((r) => setTimeout(r, 30));
    try {
      save(new Blob(positionsCsv(history, range), { type: 'text/csv' }), fileName(range, 'csv'));
    } finally {
      savingCsv = false;
    }
  }

  function downloadGeoJson() {
    save(new Blob([staysGeoJson(history, range)], { type: 'application/geo+json' }), fileName(range, 'geojson'));
  }

  // ---- The place under a click -----------------------------------------------------------
  // Kept as a point, so the card follows the selected time and place.
  let pickedAt = $state.raw<{ x: number; y: number; r: number } | null>(null);
  const spot = $derived(pickedAt ? spotAt(view, viewGeo, towns, range, pickedAt, showHome ? [] : zones) : null);
  $effect(() => {
    void mode;
    untrack(() => (pickedAt = null));
  });
  let hoods = $state.raw<Hoods | null>(null);
  const spotHood = $derived(spot && hoods ? nearestHood(hoods, spot.place.lat, spot.place.lon) : null);
  const spotName = $derived(spot ? (spot.place.name ?? spotHood ?? spot.city?.name ?? 'A place in open country') : '');
  // Under the name: the part of town and the town, whichever the name isn't already.
  const spotWhere = $derived(spot ? [spotHood, spot.city?.name].filter((x) => x && x !== spotName).join(', ') : '');
  const spotWhen = $derived.by(() => {
    if (!spot) return '';
    const a = formatDay(spot.first);
    const b = formatDay(spot.last);
    return a === b ? a : `${a} to ${b}`;
  });

  const townName = (c: City | null) => (c ? c.name : 'open country');
  const stayed = (nights: number, hours: number) => (nights ? plural(nights, 'night') : plural(Math.max(1, Math.round(hours)), 'hour'));

  /** The year a selection covers exactly, if it does. */
  const pickedYear = $derived(selection ? years.find((y) => { const r = yearRange(y); return r.start === selection!.start && r.end === selection!.end; }) ?? null : null);

  let heading: HTMLHeadingElement;
  let aside: HTMLElement;
  onMount(() => {
    heading.focus({ preventScroll: true });
    loadGazetteer().then((g) => (gaz = g), () => (townsFailed = true));
    loadHoods().then((h) => (hoods = h), () => {});
  });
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
      <AtlasMap bind:this={atlasMap} data={view} {range} onpick={(at) => (pickedAt = at)} bind:mode {theme} sample={loaded.sample} {overlay} {replay}>
        {#if mode === 'replay'}
          <ReplayBar {range} bind:time={replayTime} bind:playing status={replayStatus} />
        {/if}
        <div class="spot-slot" aria-live="polite">
          {#if spot}
            <section class="spot" aria-label="Place details">
              <div class="spot-head">
                <h2 class="spot-name">{spotName}</h2>
                <button type="button" class="icon-btn" aria-label="Close the place details" onclick={() => (pickedAt = null)}>
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" /></svg>
                </button>
              </div>
              {#if spotWhere}<p class="spot-town">In {spotWhere}</p>{/if}
              <p class="num spot-coords">{formatCoords(spot.place.lat, spot.place.lon, 4)}</p>
              <p class="spot-facts">
                {plural(spot.stays, 'stay')}, {stayed(spot.nights, spot.hours)}<br />
                <span class="num">{spotWhen}</span>
              </p>
              <p class="spot-links">
                <a href={mapLinks(spot.place).osm} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
                <a href={mapLinks(spot.place).google} target="_blank" rel="noopener noreferrer">Google Maps</a>
              </p>
              <p class="spot-note">Each link opens this one point on that site.</p>
              {#if spot.city && where?.city?.index !== spot.city.index}
                <button type="button" class="btn" onclick={() => goTo({ country: spot!.city!.country, city: spot!.city! })}>Show only {spot.city.name}</button>
              {/if}
            </section>
          {/if}
        </div>
      </AtlasMap>
      <Timeline {bins} {selection} onselect={(r) => (selection = r)} />
    </main>

    <aside bind:this={aside}>
      {#if where}
        <nav class="crumbs" aria-label="Place">
          <button type="button" class="crumb" onclick={() => goTo(null)}>All places</button>
          <span aria-hidden="true">›</span>
          {#if where.city}
            <button type="button" class="crumb" onclick={() => goTo({ country: where!.country })}>{countryName(where.country)}</button>
            <span aria-hidden="true">›</span>
          {/if}
          <span aria-current="page">{whereName(where)}</span>
        </nav>
      {/if}
      <h1 bind:this={heading} tabindex="-1">{title}</h1>
      <dl class="figures">
        <div><dt>countries</dt><dd>{facts ? count.format(facts.countries.length) : '…'}</dd></div>
        <div><dt>cities and towns</dt><dd>{facts ? count.format(facts.cities) : '…'}</dd></div>
        <div><dt>travelled</dt><dd>{formatDistance(totals.metres)}</dd></div>
        <div><dt>nights away</dt><dd>{facts ? count.format(facts.nightsAway) : '…'}</dd></div>
      </dl>

      {#if townsFailed}
        <p class="note">The town list didn’t load, so places can’t be named. The map still works.</p>
      {:else if !facts}
        <p class="note">Naming your places…</p>
      {:else}
        {#if !where && facts.byCountry.length > 1}
          <section class="places" aria-labelledby="countries">
            <h2 id="countries">Countries</h2>
            <ol>
              {#each facts.byCountry as c (c.code)}
                <li>
                  <button type="button" class="pick" aria-label="Show only {countryName(c.code)}" onclick={() => goTo({ country: c.code })}>
                    <span class="name">{countryName(c.code)}</span>
                    <span class="amount">{stayed(c.nights, c.hours)}</span>
                  </button>
                </li>
              {/each}
            </ol>
          </section>
        {/if}

        {#if facts.top.length && !where?.city}
          <section class="places" aria-labelledby="most-visited">
            <h2 id="most-visited">Most visited</h2>
            <ol>
              {#each facts.top.slice(0, where ? 8 : 5) as t (t.city.index)}
                <li>
                  <button type="button" class="pick" aria-label="Show only {t.city.name}" onclick={() => goTo({ country: t.city.country, city: t.city })}>
                    <span class="place">
                      <span class="name">{t.city.name}</span>
                      <span class="num coords">{formatCoords(t.city.lat, t.city.lon)}</span>
                    </span>
                    <span class="amount">{stayed(t.nights, t.hours)}</span>
                  </button>
                </li>
              {/each}
            </ol>
          </section>
        {/if}

        {#if facts.farthest}
          <div class="fact">
            <span class="label">Farthest from home</span>
            <span class="name">{townName(facts.farthest.city)}</span>
            <span class="amount">{formatDistance(facts.farthest.km * 1000)}</span>
            <span class="num when">{formatDay(facts.farthest.when)}</span>
          </div>
        {/if}
        {#if facts.longest && facts.longest.km >= 1}
          <div class="fact">
            <span class="label">Longest journey</span>
            <span class="name">{townName(facts.longest.from)} to {townName(facts.longest.to)}</span>
            <span class="amount">{formatDistance(facts.longest.km * 1000)}</span>
            <span class="num when">{formatDay(facts.longest.when)}</span>
          </div>
        {/if}
      {/if}

      <div class="home">
        {#if geo.homes.length}
          <label class="check">
            <input type="checkbox" name="show-home" bind:checked={showHome} />
            Show my home on the map
          </label>
          <p class="note">{showHome ? 'Home is shown. It stays on this device either way.' : 'Home is hidden: nothing is drawn inside the dashed circle, which is shifted so its middle isn’t your door.'}</p>
        {/if}
        <div class="privacy">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
          <p>Read on this device. Nothing is uploaded, and closing the tab clears it.</p>
        </div>
      </div>

      <section class="downloads" aria-labelledby="downloads">
        <h2 id="downloads">Download</h2>
        <div class="buttons">
          <button type="button" class="btn" onclick={downloadPoster} disabled={making}>{making ? 'Drawing the poster…' : 'Poster (PNG)'}</button>
          <button type="button" class="btn" onclick={downloadCsv} disabled={savingCsv}>{savingCsv ? 'Saving…' : 'Positions (CSV)'}</button>
          <button type="button" class="btn" onclick={downloadGeoJson}>Map data (GeoJSON)</button>
        </div>
        {#if saveError}<p class="note error-note" role="alert">{saveError}</p>{/if}
        <p class="note">All three cover the selected time{where ? ` in ${whereName(where)}` : ''}. The poster always hides home. The CSV lists every position and the GeoJSON your stays and journeys, home included: they are your own data.</p>
      </section>

      <p class="note">
        {plural(totals.days, 'day')} recorded, {plural(totals.stays, 'stay')} and {plural(totals.journeys, 'journey')}, from {count.format(totals.points)} positions in {loaded.summary.formats.map((f) => FORMAT_NAMES[f]).join(' and ')}.
        {#if loaded.history.visits.some((v) => v.derived)}Stays and journeys were worked out from the positions.{/if}
        Town and neighbourhood names from GeoNames.
      </p>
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
  .figures { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-md); border-top: 1px solid var(--color-ink); }
  .figures div { padding: var(--space-sm) 0; border-bottom: 1px solid var(--color-rule); display: flex; flex-direction: column-reverse; gap: 2px; }
  .figures dd { margin: 0; font-size: var(--text-xl); font-weight: 500; line-height: 1.15; font-variant-numeric: tabular-nums; }
  .figures dt { font-size: var(--text-sm); color: var(--color-muted); }
  .note { font-size: var(--text-sm); color: var(--color-muted); }
  h2 { font-size: var(--text-lg); padding-bottom: var(--space-sm); border-bottom: 1px solid var(--color-ink); overflow-wrap: break-word; min-width: 0; text-wrap: balance; }
  .places ol { margin: 0; padding: 0; list-style: none; }
  .places li { border-bottom: 1px solid var(--color-rule); }
  .pick {
    width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-sm); align-items: baseline;
    padding: var(--space-xs) var(--space-2xs); margin: 0; border: 0; border-radius: 4px; background: none; color: inherit; text-align: left; cursor: pointer;
    transition: background-color var(--dur-short) var(--ease-out);
  }
  .pick:hover { background: var(--color-paper-3); }
  .pick:active { background: var(--color-paper-2); }
  .pick:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; transition: none; }
  .crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); font-size: var(--text-sm); color: var(--color-muted); }
  .crumbs [aria-current] { color: var(--color-ink); font-weight: 500; }
  .crumb {
    padding: 0; border: 0; background: none; color: var(--color-ink); font: inherit; cursor: pointer; white-space: nowrap;
    text-decoration: underline; text-decoration-color: var(--color-accent); text-underline-offset: 0.18em; min-height: 32px;
  }
  .crumb:hover { text-decoration-thickness: 2px; }
  .crumb:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .place { display: flex; flex-direction: column; min-width: 0; }
  .name { font-weight: 500; font-size: var(--text-lg); overflow-wrap: break-word; }
  .coords, .when { font-size: var(--text-xs); color: var(--color-muted); }
  .amount { font-size: var(--text-sm); font-variant-numeric: tabular-nums; color: var(--color-ink-2); white-space: nowrap; }
  .fact { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px var(--space-sm); align-items: baseline; }
  .fact .label, .fact .when { grid-column: 1 / -1; }
  .fact .label { font-size: var(--text-sm); color: var(--color-muted); }
  .home { display: flex; flex-direction: column; gap: var(--space-xs); padding-top: var(--space-md); border-top: 1px solid var(--color-rule); }
  .check { display: flex; align-items: center; gap: var(--space-sm); font-size: var(--text-sm); min-height: 44px; cursor: pointer; }
  .check input { width: 18px; height: 18px; margin: 0; accent-color: var(--color-accent); cursor: pointer; }
  .spot-slot { display: contents; }
  .spot {
    position: absolute; top: calc(var(--space-md) + 56px); left: var(--space-md); width: min(290px, calc(100% - 2 * var(--space-md) - 56px));
    display: flex; flex-direction: column; gap: var(--space-2xs); padding: var(--space-sm) var(--space-md) var(--space-md);
    background: var(--color-paper-2); border-radius: var(--radius-entry); box-shadow: 0 0 0 1px var(--color-ink), var(--shadow-lift); cursor: default;
  }
  .spot-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-sm); }
  .spot-name { font-size: var(--text-lg); padding: var(--space-2xs) 0 0; border: 0; }
  .spot-head .icon-btn { flex: none; }
  .spot-town, .spot-note { font-size: var(--text-sm); color: var(--color-muted); }
  .spot-coords { font-size: var(--text-xs); color: var(--color-muted); }
  .spot-facts { font-size: var(--text-sm); }
  .spot-links { display: flex; gap: var(--space-md); font-size: var(--text-sm); font-weight: 500; margin-top: var(--space-2xs); }
  .spot .btn { align-self: flex-start; margin-top: var(--space-xs); }
  .spot p { margin: 0; }
  .downloads { display: flex; flex-direction: column; gap: var(--space-sm); }
  .buttons { display: flex; flex-wrap: wrap; gap: var(--space-xs); }
  .error-note { color: var(--color-ink); }
  .privacy { display: flex; gap: var(--space-sm); font-size: var(--text-sm); color: var(--color-muted); }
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
