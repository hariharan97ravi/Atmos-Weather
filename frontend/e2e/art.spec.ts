/**
 * The painted-art player with a home-made clip, against the build made with mode 'e2e' (the only build that
 * reads the test manifest), plus checks that the production build carries neither the test hook nor Lottie.
 */
import { chromium, expect, test, type Page } from '@playwright/test';
import { CHANNEL, CLIP, recordClip, serveClip, type Clip } from './clip';
import { mockServices } from './mock';

const E2E_PORT = 4174;
const PROD_PORT = 4173;

test.use({ baseURL: `http://localhost:${E2E_PORT}` });

let clip: Clip;
test.beforeAll(async () => {
  // Its own browser on the software encoder: the default one sometimes records nothing in headless mode.
  const browser = await chromium.launch({ channel: CHANNEL, args: ['--disable-gpu'] });
  const page = await browser.newPage({ baseURL: `http://localhost:${E2E_PORT}` });
  clip = await recordClip(page);
  await browser.close();
  expect(clip.webm.length).toBeGreaterThan(1000);
});

/**
 * A fixed motion level. The automatic one is measured from the frame rate after load, and on a slow renderer (CI's
 * software-rendered Chromium) it settles on the low tier, which rightly shows the poster only and removes the video.
 */
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('atmos.settings')) localStorage.setItem('atmos.settings', JSON.stringify({ units: 'auto', motion: 'high' }));
  });
});

const art = (page: Page) => page.locator('.atm-art-media');
const video = (page: Page) => art(page).locator('video');

/** The art shows something: a playing video, or a poster that decoded. Never a blank panel. */
async function artIsVisible(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>('.atm-art-media video[data-playing="true"]');
    const img = document.querySelector<HTMLImageElement>('.atm-art-media img');
    return (!!v && v.readyState >= 2) || (!!img && img.complete && img.naturalWidth > 0);
  });
}

test('video_plays_after_poster', async ({ page, context }) => {
  await mockServices(context);
  const calls = await serveClip(context, clip);
  await page.goto('/');
  await expect(art(page).locator('img')).toHaveAttribute('src', CLIP.poster);
  await expect(video(page)).toHaveAttribute('data-playing', 'true');
  expect(await art(page).getAttribute('aria-hidden')).toBe('true');
  const state = await video(page).evaluate((v: HTMLVideoElement) => ({ muted: v.muted, paused: v.paused, src: v.currentSrc }));
  expect(state).toEqual({ muted: true, paused: false, src: expect.stringContaining(CLIP.webm) });
  // The video faded in over the poster.
  await expect.poll(() => video(page).evaluate((v) => getComputedStyle(v).opacity)).toBe('1');
  // The browser asked in byte ranges, and the player then asked once for the whole file.
  expect(calls.video.some((range) => range !== null)).toBe(true);
  await expect.poll(() => calls.video.filter((range) => range === null).length).toBeGreaterThanOrEqual(1);
});

async function viewOnceWithServiceWorker(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 10_000 });
  // Now every request goes through the service worker.
  await page.reload();
  await expect(video(page)).toHaveAttribute('data-playing', 'true');
  await expect
    .poll(() =>
      page.evaluate(async () => (await (await caches.open('atmos-art')).keys()).map((r) => new URL(r.url).pathname).sort()),
    )
    .toEqual([CLIP.poster, CLIP.webm].sort());
}

test('art_still_shows_offline_with_service_worker', async ({ page, context }) => {
  await mockServices(context);
  await serveClip(context, clip);
  await viewOnceWithServiceWorker(page);

  await context.setOffline(true);
  await context.route((url) => url.hostname !== 'localhost' || url.pathname.startsWith('/art/'), (route) =>
    route.abort('internetdisconnected'),
  );
  await page.reload();
  await expect(art(page).locator('img')).toHaveAttribute('src', CLIP.poster);
  await expect.poll(() => artIsVisible(page)).toBe(true);
  // From the cache the video plays too.
  await expect(video(page)).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('[data-placeholder]')).toHaveCount(0);
  await context.setOffline(false);
});

test('service_worker_still_caches_no_api_answer', async ({ page, context }) => {
  const calls = await mockServices(context);
  await serveClip(context, clip);
  await viewOnceWithServiceWorker(page);
  expect(calls.api.length).toBeGreaterThan(0);
  expect(calls.reverse.length).toBeGreaterThan(0);
  const cached = await page.evaluate(async () => {
    const all: Record<string, string[]> = {};
    for (const name of await caches.keys()) all[name] = (await (await caches.open(name)).keys()).map((r) => r.url);
    return all;
  });
  const urls = Object.values(cached).flat();
  expect(urls.length).toBeGreaterThan(0);
  for (const url of urls) {
    expect(new URL(url).hostname, url).toBe('localhost');
    expect(url).not.toMatch(/bigdatacloud|api\.example\.com|\/api\//i);
  }
  expect(cached['atmos-art']?.every((url) => new URL(url).pathname.startsWith('/art/'))).toBe(true);
});

test('production_build_has_no_test_hook_or_lottie', async ({ request }) => {
  const origin = `http://localhost:${PROD_PORT}`;
  const sw = await (await request.get(`${origin}/sw.js`)).text();
  // Every script of the app is precached, so the list covers lazy chunks too.
  const scripts = [...sw.matchAll(/url:\s*"([^"]+\.js)"/g)].map((m) => m[1]!);
  expect(scripts.length).toBeGreaterThan(1);
  for (const script of [...scripts, 'sw.js']) {
    expect(script).not.toMatch(/lottie/i);
    const text = await (await request.get(`${origin}/${script}`)).text();
    expect(text, script).not.toContain('__atmosArt');
    expect(text, script).not.toMatch(/lottie/i);
  }
  // Art is cached only once viewed, never precached.
  expect(sw).not.toMatch(/url:\s*"art\//);
});
