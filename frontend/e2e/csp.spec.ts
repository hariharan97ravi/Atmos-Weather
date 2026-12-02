/**
 * The shipped security headers (public/_headers) against a production build made the way it ships: VITE_API_URL=/,
 * so the API is same-origin as behind the Pages proxy. Mode 'e2e' only adds the test clip (see art.spec.ts).
 * The headers are read from the real file and put on every page response by request routing, so the test and the
 * shipped policy cannot drift. Any CSP violation fails the test.
 */
import { readFileSync } from 'node:fs';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CHANNEL, recordClip, serveClip, type Clip } from './clip';
import { forecast, mockServices } from './mock';

const CSP_PORT = 4175;
const BASE = `http://localhost:${CSP_PORT}`;

test.use({ baseURL: BASE });

/** The headers of one rule in a Cloudflare Pages _headers file. */
function rule(file: string, pattern: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let current: string | null = null;
  for (const line of file.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      continue;
    }
    const match = /^\s+([^:]+):\s*(.*)$/.exec(line);
    if (current === pattern && match) headers[match[1]!.trim().toLowerCase()] = match[2]!.trim();
  }
  return headers;
}

const SITE_HEADERS = rule(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'), '/*');

let clip: Clip;
test.beforeAll(async () => {
  expect(SITE_HEADERS['content-security-policy']).toMatch(/script-src 'self';/);
  const browser = await chromium.launch({ channel: CHANNEL, args: ['--disable-gpu'] });
  const page = await browser.newPage({ baseURL: BASE });
  clip = await recordClip(page);
  await browser.close();
});

/** The site's own files get the _headers headers; the API and art are answered by the test. */
async function serveWithHeaders(context: BrowserContext) {
  // Registered first, so the more specific routes below win for their paths.
  await context.route(
    (url) => url.host === `localhost:${CSP_PORT}`,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...SITE_HEADERS } });
    },
  );
  await mockServices(context, { places: [{ name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.75, lon: 4.85 }] });
  await serveClip(context, clip);
  // The same-origin API, as the Pages Function would answer it.
  await context.route(`${BASE}/api/v1/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const body =
      path === '/api/v1/weather'
        ? forecast({ condition: 'rain' })
        : path === '/api/v1/air-quality'
          ? { aqi: 42, main_pollutant: 'pm2_5', pm2_5: 9, pm10: 14 }
          : path === '/api/v1/places/search'
            ? [{ name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.75, lon: 4.85 }]
            : { error: 'not_found' };
    return route.fulfill({ status: body && 'error' in body ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

/** Every violation the page reports, by event and by console. */
async function watchViolations(page: Page) {
  const logged: string[] = [];
  page.on('console', (message) => {
    if (/content.security.policy/i.test(message.text())) logged.push(message.text());
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __csp: seen });
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push(`${event.effectiveDirective} blocked ${event.blockedURI} (${event.sourceFile}:${event.lineNumber})`),
    );
  });
  return {
    console: logged,
    events: () => page.evaluate(() => (window as Window & { __csp?: string[] }).__csp ?? []),
  };
}

test('app_runs_under_the_shipped_csp', async ({ page, context }) => {
  await serveWithHeaders(context);
  const violations = await watchViolations(page);
  const api: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/')) api.push(request.url());
  });

  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toBe(SITE_HEADERS['content-security-policy']);

  // Home: weather from the same-origin API, the art clip playing.
  await expect(page.locator('.atm-art-media video')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(api.length).toBeGreaterThan(0);
  for (const url of api) expect(new URL(url).origin).toBe(BASE);

  // Search.
  await page.getByRole('button', { name: 'Search places' }).click();
  const sheet = page.getByRole('dialog', { name: 'Search places' });
  await sheet.getByLabel('Search for a city').fill('Lyon');
  await sheet.getByRole('button', { name: /^Lyon/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lyon');

  // Settings.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/\/$/);

  // Pause and play again.
  const pause = page.getByRole('button', { name: 'Pause animations', exact: true });
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'false');

  // The service worker installs and then serves the page.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 10_000 });
  const fromWorker = await page.reload();
  expect(fromWorker?.fromServiceWorker()).toBe(true);
  // The worker's precached page keeps the policy it was served with.
  expect(fromWorker?.headers()['content-security-policy']).toBe(SITE_HEADERS['content-security-policy']);
  await expect(page.locator('.atm-art-media video')).toHaveAttribute('data-playing', 'true');

  expect(await violations.events()).toEqual([]);
  expect(violations.console).toEqual([]);

  // The watcher itself works: an inline script is refused and reported.
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__inlineRan = true';
    document.body.append(script);
  });
  await expect.poll(() => violations.events()).toEqual([expect.stringMatching(/^script-src-elem blocked inline/)]);
  expect(await page.evaluate(() => 'inlineRan' in window || '__inlineRan' in window)).toBe(false);
});
