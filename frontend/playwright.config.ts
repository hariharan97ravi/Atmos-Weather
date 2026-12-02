import { defineConfig, devices } from '@playwright/test';
import { CHANNEL } from './e2e/clip';

const PORT = 4173;
const E2E_PORT = 4174;
const CSP_PORT = 4175;

/**
 * End-to-end tests against a production build. Every outside request is mocked or blocked (see e2e/mock.ts),
 * and the device location is a fake one at a public landmark.
 * `npm run test:e2e` runs the checks; `npx playwright test --project=shots` saves the review screenshots.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Locally the installed Edge, so nothing is downloaded; in CI Playwright's own Chromium (see e2e/clip.ts).
    ...devices['Desktop Edge'],
    channel: CHANNEL,
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
    permissions: ['geolocation'],
    locale: 'en-GB',
    timezoneId: 'Europe/Paris',
  },
  projects: [
    { name: 'e2e', testMatch: /(responsive|fit|theme|art|pause|csp)\.spec\.ts/ },
    { name: 'shots', testMatch: 'shots.spec.ts' },
  ],
  webServer: [
    {
      command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
      port: PORT,
      reuseExistingServer: false,
      timeout: 180_000,
      // Requests to this host never leave the browser: the tests answer them.
      env: { VITE_API_URL: 'https://api.example.com' },
    },
    {
      // Only art.spec.ts and pause.spec.ts use this build: mode 'e2e' lets the page supply a test clip (src/art/manifest.ts).
      command: `npx vite build --mode e2e --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${E2E_PORT} --strictPort --bypass-lock`,
      port: E2E_PORT,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_API_URL: 'https://api.example.com' },
    },
    {
      // Only csp.spec.ts uses this build: the API on the same origin, as shipped behind the Pages proxy, plus the test clip.
      command: `npx vite build --mode e2e --outDir dist-csp && npx vite preview --outDir dist-csp --port ${CSP_PORT} --strictPort --bypass-lock`,
      port: CSP_PORT,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_API_URL: '/' },
    },
  ],
});
