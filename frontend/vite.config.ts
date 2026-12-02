import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { isApiUrl } from './src/lib/apiUrl.ts';

const SKY = '#0b1424';

export default defineConfig({
  plugins: [
    tailwindcss(),
    {
      name: 'require-api-url',
      apply: 'build',
      configResolved({ env }) {
        if (!isApiUrl(String(env.VITE_API_URL ?? '').trim())) {
          throw new Error(
            'VITE_API_URL must be an absolute http(s) URL without credentials, "?" or "#", ' +
              'or "/" for same origin. ' +
              'Set it before building (see frontend/.env.example).',
          );
        }
      },
    },
    VitePWA({
      // A new version takes over on the next load, so nobody is left on an old build.
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      // The glob below already precaches every icon.
      includeManifestIcons: false,
      manifest: {
        name: 'Atmos',
        short_name: 'Atmos',
        description: 'Live weather with animated skies.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: SKY,
        theme_color: SKY,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The app shell only. Art is never precached: it is cached once viewed (below).
        // The plugin adds the manifest itself.
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['art/**'],
        navigateFallback: 'index.html',
        // Server paths, if the API shares this origin, must reach the server and not get the app shell.
        navigateFallbackDenylist: [/^\/art\//, /^\/api\//, /^\/docs/, /^\/openapi\.json/, /^\/health/, /^\/ready/],
        // autoUpdate: a new version takes over at once instead of waiting for every tab to close (see lib/pwa.ts).
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // The one runtime cache: our own art files, once viewed, so the art still shows offline. API and
        // BigDataCloud answers are never stored by the service worker; the offline forecast comes from the
        // app's own cache, which holds rounded coordinates only.
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/art/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'atmos-art',
              // Video is asked for in byte ranges: answer them from the whole file in the cache.
              rangeRequests: true,
              // Only whole files; the player fetches the video whole once so there is one (see ArtPlayer).
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 20 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        // framer-motion marks its files "use client" for server rendering, which this app does not do.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('framer-motion')) return;
        warn(warning);
      },
    },
  },
  test: {
    environment: 'jsdom',
    // css: tests read stylesheets as text, and without this they arrive empty.
    css: true,
    // Playwright owns e2e/.
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
  },
});
