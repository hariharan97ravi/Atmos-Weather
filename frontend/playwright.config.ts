import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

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
    // The installed Edge, so nothing is downloaded.
    ...devices['Desktop Edge'],
    channel: 'msedge',
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
    permissions: ['geolocation'],
    locale: 'en-GB',
    timezoneId: 'Europe/Paris',
  },
  projects: [
    { name: 'e2e', testMatch: /(responsive|fit|theme)\.spec\.ts/ },
    { name: 'shots', testMatch: 'shots.spec.ts' },
  ],
  webServer: {
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 180_000,
    // Requests to this host never leave the browser: the tests answer them.
    env: { VITE_API_URL: 'https://api.example.com' },
  },
});
