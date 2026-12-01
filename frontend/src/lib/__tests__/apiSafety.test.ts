import { expect, test } from 'vitest';

// Everything shipped to the browser, as raw text. Tests are left out: they name the banned strings.
// public/ ships as is, and vite.config.ts writes the web manifest and the service worker.
const sources = import.meta.glob<string>(
  [
    '../../**/*',
    '../../../index.html',
    '../../../vite.config.ts',
    '../../../public/**/*.{svg,json,webmanifest,txt,js,html,xml}',
    '!**/__tests__/**',
    '!**/*.test.*',
  ],
  { query: '?raw', import: 'default', eager: true },
);

const ALLOWED_ENV = ['VITE_API_URL', 'VITE_SENTRY_DSN'];

function violations(text: string): string[] {
  return [
    // Every API host ends this way (air-quality-api., geocoding-api.); the attribution link does not.
    ...(text.match(/api\.open-meteo\.com/gi) ?? []),
    ...(text.match(/ORIGIN_SECRET|X-Origin-Secret/gi) ?? []),
    // Any VITE_ name, so bracket access and destructuring are caught too.
    ...(text.match(/\bVITE_\w*/g) ?? []).filter((name) => !ALLOWED_ENV.includes(name)),
  ];
}

test('test_scanner_catches_banned_strings_and_allows_attribution', () => {
  for (const bad of [
    'https://api.open-meteo.com/v1/forecast',
    'https://air-quality-api.open-meteo.com/v1',
    'https://geocoding-api.open-meteo.com/v1',
    'ORIGIN_SECRET',
    "headers['x-origin-secret']",
    'import.meta.env.VITE_API_KEY',
    "import.meta.env['VITE_TOKEN']",
  ]) {
    expect(violations(bad), bad).not.toEqual([]);
  }
  expect(
    violations('<a href="https://open-meteo.com/">x</a> import.meta.env.VITE_API_URL import.meta.env.VITE_SENTRY_DSN'),
  ).toEqual([]);
});

test('test_frontend_sources_hold_no_upstream_hosts_or_secrets', () => {
  const files = Object.keys(sources);
  // Guards against a glob that silently matches nothing.
  expect(files.some((f) => f.endsWith('index.html'))).toBe(true);
  expect(files.some((f) => f.endsWith('main.tsx'))).toBe(true);
  expect(files.some((f) => f.endsWith('vite.config.ts'))).toBe(true);
  expect(files.some((f) => f.includes('/public/'))).toBe(true);
  expect(files.some((f) => f.includes('.test.'))).toBe(false);
  const found = Object.entries(sources).flatMap(([file, text]) => violations(text).map((v) => `${file}: ${v}`));
  expect(found).toEqual([]);
});
