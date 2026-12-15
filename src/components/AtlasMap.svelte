<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte';
  import { boundsOf, type AtlasData, type Range } from '../lib/atlas';
  import { loadBasemap, loadDetail, type Basemap } from '../lib/map/basemap';
  import { DETAIL_ZOOM, drawBase, drawData, type MapMode, type Overlay, type Palette, type ReplayState } from '../lib/map/layers';
  import { positionAt } from '../lib/replay';
  import { renderPoster, type PosterText } from '../lib/poster';
  import type { Label, Zone } from '../lib/map/layers';
  import { clampView, fitBounds, metresPerPixel, scaleOf, zoomAround, type Size, type View } from '../lib/map/mercator';

  let {
    data,
    range,
    mode = $bindable<MapMode>('contours'),
    theme,
    sample = false,
    overlay = { zones: [], labels: [] },
    replay = null,
    onpick,
    children,
  }: {
    data: AtlasData;
    range: Range;
    mode?: MapMode;
    theme: string;
    sample?: boolean;
    overlay?: Overlay;
    /** In the Replay view: the track and the moment being shown. */
    replay?: ReplayState | null;
    /**
     * A click (or Enter) on the map: where, in world coordinates, and how near
     * counts as "here". Null when Escape closes what was picked.
     */
    onpick?: (at: { x: number; y: number; r: number } | null) => void;
    /** Extra controls drawn over the map, such as the replay bar. */
    children?: Snippet;
  } = $props();

  const MODES: [MapMode, string][] = [
    ['contours', 'Contours'],
    ['points', 'Points'],
    ['journeys', 'Journeys'],
    ['replay', 'Replay'],
  ];
  const LEGEND: Record<MapMode | 'detail', string> = {
    contours: 'Each ring inward is more time spent',
    detail: 'Each dot is a place you stayed, bigger for longer. Click one for details.',
    points: 'Each square is a recorded position',
    journeys: 'Each arc is one journey',
    replay: 'The bright line is the last three days',
  };

  let box: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let size = $state<Size>({ width: 0, height: 0 });
  let view = $state<View>({ x: 0.5, y: 0.5, z: 2 });
  let base: Basemap | null = null;
  let baseFailed = $state(false);

  // ---- Colours, read from the theme's tokens ------------------------------------------
  let palette: Palette | null = null;
  let paletteVersion = 0;

  function readPalette(): Palette {
    const css = getComputedStyle(box);
    const get = (name: string) => css.getPropertyValue(name).trim();
    const accent = get('--color-accent');
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    probe.fillStyle = accent;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return { water: get('--color-water'), land: get('--color-land'), ink: get('--color-ink'), grid: get('--color-grid'), contour: get('--color-contour'), urban: get('--color-urban'), accent, accentRgb: [r, g, b] };
  }

  let dataVersion = 0;
  $effect(() => {
    void data;
    dataVersion++;
    request();
  });

  let overlayVersion = 0;
  $effect(() => {
    void overlay;
    overlayVersion++;
    request();
  });

  $effect(() => {
    void theme;
    palette = null; // read again on the next frame, once the new theme is on the page
    request();
  });

  // ---- Drawing --------------------------------------------------------------------------
  // The data layer is drawn into its own canvas. While you drag or zoom, that
  // picture is moved and scaled; once you stop, it is drawn again properly.
  const dataCanvas = document.createElement('canvas');
  // The world map is drawn here and, while you drag or zoom, moved rather than drawn again.
  const baseCanvas = document.createElement('canvas');
  let baseView: View | null = null;
  let baseKey = '';
  let baseVersion = 0;
  let drawnView: View | null = null;
  let drawnKey = '';
  let interacting = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  function request() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = 0;
    if (!canvas || !size.width) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(size.width * dpr);
    const h = Math.round(size.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (!palette) {
      palette = readPalette();
      paletteVersion++;
    }
    const ctx = canvas.getContext('2d')!;
    const f = { view, size, dpr };
    const bKey = `${baseVersion}|${paletteVersion}|${overlayVersion}|${w}x${h}`;
    const baseMoved = !baseView || baseView.x !== view.x || baseView.y !== view.y || baseView.z !== view.z;
    if (bKey !== baseKey || (baseMoved && !interacting)) {
      if (baseCanvas.width !== w || baseCanvas.height !== h) {
        baseCanvas.width = w;
        baseCanvas.height = h;
      }
      drawBase(baseCanvas.getContext('2d')!, base, f, palette, overlay.zones);
      baseView = { ...view };
      baseKey = bKey;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = palette.water;
    ctx.fillRect(0, 0, w, h);
    shifted(ctx, baseCanvas, baseView!, dpr);

    const key = `${dataVersion}|${mode}|${range.start}|${range.end}|${paletteVersion}|${overlayVersion}|${w}x${h}|${mode === 'replay' ? replay?.time : ''}`;
    const moved = !drawnView || drawnView.x !== view.x || drawnView.y !== view.y || drawnView.z !== view.z;
    if (key !== drawnKey || (moved && !interacting)) {
      if (dataCanvas.width !== w || dataCanvas.height !== h) {
        dataCanvas.width = w;
        dataCanvas.height = h;
      }
      drawData(dataCanvas.getContext('2d')!, mode, data, range, f, palette, overlay, replay);
      drawnView = { ...view };
      drawnKey = key;
    }
    shifted(ctx, dataCanvas, drawnView!, dpr);
  }

  /** A layer drawn for view `at`, moved and scaled to where the view is now. */
  function shifted(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, at: View, dpr: number) {
    const k = scaleOf(view.z) / scaleOf(at.z);
    const dx = (at.x - view.x) * scaleOf(view.z) + (size.width / 2) * (1 - k);
    const dy = (at.y - view.y) * scaleOf(view.z) + (size.height / 2) * (1 - k);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(layer, dx, dy, size.width * k, size.height * k);
  }

  $effect(() => {
    // Redraw whenever any of these change.
    void [mode, range.start, range.end, view.x, view.y, view.z, size.width, size.height, replay?.time];
    request();
  });

  // During a replay the map keeps you in view: once the marker nears an edge, it recentres.
  $effect(() => {
    // Runs when the replay moves on, not when you drag the map yourself.
    if (mode !== 'replay' || !replay) return;
    const at = positionAt(replay.track, replay.time);
    untrack(() => {
      if (!at || !size.width) return;
      // Inside a hidden home, follow the circle rather than the hidden position.
      const zone = overlay.zones.find((z) => (at.x - z.x) ** 2 + (at.y - z.y) ** 2 < z.r * z.r);
      const here = zone ?? at;
      const s = scaleOf(view.z);
      const sx = (here.x - view.x) * s + size.width / 2;
      const sy = (here.y - view.y) * s + size.height / 2;
      const mx = size.width * 0.18;
      const my = size.height * 0.18;
      if (sx < mx || sy < my || sx > size.width - mx || sy > size.height - my) moveTo({ ...view, x: here.x, y: here.y }, false);
    });
  });

  function moveTo(next: View, live = true) {
    view = clampView(next, size);
    if (live) {
      interacting = true;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        interacting = false;
        request();
      }, 140);
    }
  }

  /** The poster of the selected time, drawn with the page's current colours. */
  export async function poster(zones: Zone[], labels: Label[], text: PosterText): Promise<Blob> {
    const css = getComputedStyle(box);
    const colours = { ...readPalette(), paper: css.getPropertyValue('--color-paper').trim(), muted: css.getPropertyValue('--color-muted').trim() };
    return renderPoster({ base, data, range, mode, colours, zones, labels, text });
  }

  // ---- Fitting the view to your data ----------------------------------------------------
  export function fit() {
    const b = boundsOf(data, range);
    // 96 px of margin keeps fitted places clear of the view switch above and the cards below;
    // zoom 13 at most (about 6 km across), so a single place still shows the streets' worth of paths around it.
    if (b && size.width) moveTo(fitBounds(b, size, 96, 13), false);
  }

  // ---- Pointer, wheel and keyboard ------------------------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();

  function local(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = box.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // A press that doesn't move more than a few pixels is a click, not a drag.
  let press: { x: number; y: number; moved: boolean } | null = null;

  function onPointerDown(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button, a, input, .card, .spot, .replay')) return;
    canvas.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.set(e.pointerId, at);
    press = pointers.size === 1 ? { ...at, moved: false } : null;
  }

  function onPointerMove(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = local(e);
    if (press && Math.hypot(now.x - press.x, now.y - press.y) > 4) press.moved = true;
    if (pointers.size === 1) {
      const s = scaleOf(view.z);
      moveTo({ ...view, x: view.x - (now.x - prev.x) / s, y: view.y - (now.y - prev.y) / s });
      pointers.set(e.pointerId, now);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const other = a === prev ? b : a;
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      pointers.set(e.pointerId, now);
      if (before > 0 && after > 0) moveTo(zoomAround(view, Math.log2(after / before), (now.x + other.x) / 2, (now.y + other.y) / 2, size));
    }
  }

  function onPointerUp(e: PointerEvent) {
    const was = pointers.has(e.pointerId);
    pointers.delete(e.pointerId);
    if (was && press && !press.moved && e.type === 'pointerup' && mode !== 'replay') pickAt(press.x, press.y, 14);
    if (!pointers.size) press = null;
  }

  function pickAt(x: number, y: number, radius: number) {
    const s = scaleOf(view.z);
    onpick?.({ x: view.x + (x - size.width / 2) / s, y: view.y + (y - size.height / 2) / s, r: radius / s });
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const p = local(e);
    const dz = -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025);
    moveTo(zoomAround(view, Math.max(-1, Math.min(1, dz)), p.x, p.y, size));
  }

  function onDoubleClick(e: MouseEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    const p = local(e);
    moveTo(zoomAround(view, e.shiftKey ? -1 : 1, p.x, p.y, size), false);
  }

  function zoomBy(dz: number) {
    moveTo(zoomAround(view, dz, size.width / 2, size.height / 2, size), false);
  }

  function onKey(e: KeyboardEvent) {
    if (e.target !== box) return;
    const s = scaleOf(view.z);
    const step = 80 / s;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => moveTo({ ...view, x: view.x - step }, false),
      ArrowRight: () => moveTo({ ...view, x: view.x + step }, false),
      ArrowUp: () => moveTo({ ...view, y: view.y - step }, false),
      ArrowDown: () => moveTo({ ...view, y: view.y + step }, false),
      '+': () => zoomBy(1),
      '=': () => zoomBy(1),
      '-': () => zoomBy(-1),
      '0': fit,
      Enter: () => pickAt(size.width / 2, size.height / 2, Math.min(size.width, size.height) / 4),
      Escape: () => onpick?.(null),
    };
    const act = keys[e.key];
    if (act) {
      e.preventDefault();
      act();
    }
  }

  onMount(() => {
    const ro = new ResizeObserver(([entry]) => {
      const first = !size.width;
      size = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (first) fit();
      else view = clampView(view, size);
    });
    ro.observe(box);
    box.addEventListener('wheel', onWheel, { passive: false });
    loadBasemap()
      .then((b) => {
        base = b;
        baseVersion++;
        drawnKey = '';
        request();
        // Lakes, rivers and built-up areas come second, so the map isn't held up for them.
        loadDetail()
          .then((detail) => {
            base = { ...b, detail };
            baseVersion++;
            request();
          })
          .catch(() => {});
      })
      .catch(() => (baseFailed = true));
    return () => {
      ro.disconnect();
      box.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
    };
  });

  // ---- The scale bar ----------------------------------------------------------------------
  const scale = $derived.by(() => {
    if (!size.width) return null;
    const mpp = metresPerPixel(view);
    // The shortest round length that is at least 80 pixels, so its labels never touch: 80 to 200 pixels.
    const least = mpp * 80;
    const pow = 10 ** Math.floor(Math.log10(least));
    const nice = [1, 2, 5, 10].map((m) => m * pow).find((m) => m >= least) ?? 10 * pow;
    const unit = nice >= 1000 ? 'km' : 'm';
    const show = (m: number) => `${unit === 'km' ? +(m / 1000).toFixed(1) : Math.round(m)}`;
    return { px: nice / mpp, half: show(nice / 2), full: show(nice), unit };
  });

  const label = $derived(
    `${MODES.find(([m]) => m === mode)![1]} map of your location history.${overlay.zones.length ? ' Your home is hidden.' : ''} Drag or use the arrow keys to move, the plus and minus keys to zoom, and 0 to fit your data. Click a place, or press Enter for the one nearest the centre, to see when you were there.`,
  );
</script>

<!-- The map pans and zooms with the keyboard (see onKey), so it takes focus and key events. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="map"
  bind:this={box}
  role="application"
  aria-label="Map"
  aria-describedby="map-help"
  tabindex="0"
  onkeydown={onKey}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  ondblclick={onDoubleClick}
>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  <p id="map-help" class="vh">{label}</p>

  <div class="segs views" role="group" aria-label="Map view">
    {#each MODES as [m, name] (m)}
      <button type="button" class="seg" aria-pressed={mode === m} onclick={() => (mode = m)}>{name}</button>
    {/each}
  </div>

  <div class="tools">
    {#if sample}<span class="tag">Sample data</span>{/if}
    <button type="button" class="icon-btn" aria-label="Zoom in" onclick={() => zoomBy(1)}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" /></svg>
    </button>
    <button type="button" class="icon-btn" aria-label="Zoom out" onclick={() => zoomBy(-1)}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7h10" /></svg>
    </button>
    <button type="button" class="icon-btn" aria-label="Fit the map to your data" onclick={fit}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M1.5 5V1.5H5M9 1.5h3.5V5M12.5 9v3.5H9M5 12.5H1.5V9" /></svg>
    </button>
  </div>

  {@render children?.()}

  <div class="card scale" class:hidden={mode === 'replay'}>
    {#if scale}
      <div class="rule">
        <div class="bar" style:width="{scale.px}px"><span></span><span></span></div>
        <span class="num unit">{scale.unit}</span>
      </div>
      <div class="num ticks" style:width="{scale.px}px"><span>0</span><span style:left="50%">{scale.half}</span><span style:left="100%">{scale.full}</span></div>
    {/if}
    <span class="muted">{baseFailed ? 'The world map didn’t load; your data is still drawn' : 'Natural Earth basemap, drawn on your device'}</span>
  </div>

  <div class="card legend" class:hidden={mode === 'replay'}>
    {#if mode === 'contours' && view.z >= DETAIL_ZOOM}
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <path class="path" d="M3 24 L10 17 L16 20 L25 8" /><circle class="stay" cx="10" cy="17" r="3.5" /><circle class="stay" cx="23" cy="10" r="6" />
      </svg>
    {:else if mode === 'contours'}
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <circle class="ring" cx="15" cy="15" r="13" /><circle class="ring" cx="15" cy="15" r="8.5" /><circle class="core" cx="15" cy="15" r="4" />
      </svg>
    {:else if mode === 'points'}
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <rect class="dot" x="6" y="9" width="3" height="3" /><rect class="dot" x="14" y="13" width="3" height="3" /><rect class="dot" x="20" y="7" width="3" height="3" /><rect class="dot" x="11" y="20" width="3" height="3" />
      </svg>
    {:else if mode === 'journeys'}
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><path class="arc" d="M4 24 Q 10 4 26 10" /></svg>
    {:else}
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><path class="trail" d="M3 25 C 8 18, 12 22, 18 12" /><circle class="here" cx="21" cy="9" r="4" /></svg>
    {/if}
    <span>{LEGEND[mode === 'contours' && view.z >= DETAIL_ZOOM ? 'detail' : mode]}</span>
  </div>
</div>

<style>
  .map { position: relative; flex: 1; min-height: 420px; background: var(--color-water); overflow: hidden; touch-action: none; cursor: grab; user-select: none; }
  .map:active { cursor: grabbing; }
  .map:focus-visible { outline-offset: -3px; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }

  .views { position: absolute; top: var(--space-md); left: var(--space-md); }
  .tools { position: absolute; top: var(--space-md); right: var(--space-md); display: flex; isolation: isolate; flex-direction: column; gap: var(--space-xs); align-items: flex-end; }
  .tag { font-size: var(--text-xs); font-weight: 500; padding: var(--space-2xs) var(--space-sm); border-radius: 4px; background: var(--color-ink); color: var(--color-paper); }

  .card { position: absolute; bottom: var(--space-md); background: var(--color-paper-2); border: 1px solid var(--color-rule-2); border-radius: var(--radius-key); padding: var(--space-xs) var(--space-sm); font-size: var(--text-xs); color: var(--color-ink); cursor: default; }
  .scale { left: var(--space-md); display: flex; flex-direction: column; gap: var(--space-2xs); }
  .bar { display: flex; height: 5px; }
  .bar span { flex: 1; }
  .bar span:first-child { background: var(--color-ink); }
  .bar span:last-child { border: 1px solid var(--color-ink); border-left: 0; }
  .rule { display: flex; align-items: center; gap: var(--space-xs); }
  .unit { line-height: 1; }
  .ticks { position: relative; height: 1.2em; }
  .ticks span { position: absolute; top: 0; left: 0; translate: -50% 0; white-space: nowrap; }
  .ticks span:first-child { translate: 0 0; }
  .muted { color: var(--color-muted); }
  .card.hidden { display: none; }
  .legend { right: var(--space-md); display: flex; align-items: center; gap: var(--space-sm); max-width: 220px; }
  .legend svg { flex: none; }
  .ring { fill: none; stroke: var(--color-contour); stroke-width: 1; }
  .core { fill: none; stroke: var(--color-accent); stroke-width: 2; }
  .dot { fill: var(--color-accent); }
  .path { fill: none; stroke: var(--color-contour); stroke-width: 1.5; stroke-linejoin: round; }
  .stay { fill: var(--color-accent); stroke: var(--color-ink); stroke-width: 1.25; }
  .trail { fill: none; stroke: var(--color-accent); stroke-width: 3; stroke-linecap: round; }
  .here { fill: var(--color-accent); stroke: var(--color-ink); stroke-width: 1.5; }
  .arc { fill: none; stroke: var(--color-accent); stroke-width: 2; stroke-dasharray: 5 4; stroke-linecap: round; }

  @media (max-width: 40rem) {
    .legend { display: none; }
    /* The view switch fills the top row here, so the tag sits beside the fit button instead. */
    .tools { top: calc(var(--space-md) + 56px); }
    .tag { position: absolute; right: calc(100% + var(--space-xs)); bottom: 8px; white-space: nowrap; }
  }
</style>
