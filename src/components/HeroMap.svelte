<script lang="ts">
  // A drawn fragment of the survey map for the landing page: contour rings
  // around one stay, and the routes out of it. Made-up, and captioned so.
  const rings = Array.from({ length: 5 }, (_, k) => {
    const r = 26 * (5 - k);
    let d = '';
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const w = 1 + 0.15 * Math.sin(a * 3 + 0.7 + k * 0.6) + 0.07 * Math.cos(a * 5 - 1.1);
      d += `${i ? 'L' : 'M'}${(232 + Math.cos(a) * r * w * 1.2).toFixed(1)},${(318 + Math.sin(a) * r * w).toFixed(1)}`;
    }
    return d + 'Z';
  });
  const opacity = [0.55, 0.7, 0.85, 1];
</script>

<figure class="hero-map">
  <svg viewBox="0 0 520 460" role="img" aria-label="A survey map fragment: contour lines around one city and the routes out of it">
    <rect width="520" height="460" class="water" />
    <path class="land" d="M150,0 C130,70 175,120 150,190 C125,260 190,300 170,370 C160,410 140,440 150,460 L520,460 L520,0 Z" />
    <path class="grid" d="M0,92H520M0,184H520M0,276H520M0,368H520M104,0V460M208,0V460M312,0V460M416,0V460" />
    {#each rings.slice(0, 4) as d, i}
      <path class="contour" {d} style:stroke-opacity={opacity[i]} />
    {/each}
    <path class="contour-core" d={rings[4]} />
    <path class="route" d="M232,318 C280,260 300,190 360,150 C400,124 440,120 470,96" />
    <path class="route" d="M232,318 C300,330 380,360 450,410" />
    <circle class="end" cx="470" cy="96" r="5" />
    <circle class="place" cx="232" cy="318" r="3" />
    <text x="244" y="340">Lisbon</text>
  </svg>
  <figcaption><span>A sample year around one city</span><span class="num">38.72° N, 9.14° W</span></figcaption>
</figure>

<style>
  .hero-map { flex: 1 1 420px; min-width: 0; margin: 0; display: flex; flex-direction: column; gap: var(--space-xs); }
  svg { width: 100%; height: auto; display: block; border-radius: var(--radius-entry); box-shadow: 0 0 0 1px var(--color-ink); }
  .water { fill: var(--color-water); }
  .land { fill: var(--color-land); stroke: var(--color-ink); stroke-opacity: 0.5; }
  .grid { stroke: var(--color-grid); stroke-width: 0.8; fill: none; }
  .contour { fill: none; stroke: var(--color-contour); stroke-width: 1; }
  .contour-core { fill: none; stroke: var(--color-accent); stroke-width: 2; }
  .route { fill: none; stroke: var(--color-accent); stroke-width: 2; stroke-linecap: round; stroke-dasharray: 7 5; }
  .end { fill: var(--color-accent); stroke: var(--color-ink); stroke-width: 1.2; }
  .place { fill: var(--color-ink); }
  text { font-family: var(--font-body); font-weight: 500; font-size: 13px; fill: var(--color-ink); }
  figcaption { display: flex; justify-content: space-between; gap: var(--space-md); font-size: var(--text-sm); color: var(--color-muted); }
</style>
