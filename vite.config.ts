import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/**
 * The privacy lock. In the built site, the browser itself refuses any network
 * request the page tries to make (connect-src 'none'): no fetch, XHR,
 * WebSocket or beacon can carry export data anywhere, even through a bug or a
 * compromised dependency. Everything else may only come from this site.
 *
 * Only applied to production builds: the dev server needs a WebSocket for
 * hot reload.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`,
      );
    },
  };
}

export default defineConfig({
  // Relative base so the site works from any path, e.g. GitHub Pages project sites.
  base: './',
  plugins: [svelte(), contentSecurityPolicy()],
  worker: { format: 'es' },
  // No module-preload polyfill: it uses fetch(), which the policy above blocks.
  build: { target: 'es2022', modulePreload: { polyfill: false } },
});
