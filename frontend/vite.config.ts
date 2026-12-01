import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { isApiUrl } from './src/lib/apiUrl.ts';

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
  // css: tests read stylesheets as text, and without this they arrive empty.
  test: { environment: 'jsdom', css: true },
});
