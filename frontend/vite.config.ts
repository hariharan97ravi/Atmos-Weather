import { defineConfig } from 'vitest/config';
import { isApiUrl } from './src/lib/apiUrl.ts';

export default defineConfig({
  plugins: [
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
  test: { environment: 'jsdom' },
});
