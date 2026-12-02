/**
 * The "pause animations" control (WCAG 2.2.2) on a rain scene with the test clip playing, against the e2e build
 * (see art.spec.ts): once paused, nothing on screen moves by itself.
 */
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { recordClip, serveClip, type Clip } from './clip';
import { forecast, mockServices } from './mock';

const E2E_PORT = 4174;
const BASE = `http://localhost:${E2E_PORT}`;

let clip: Clip;
test.beforeAll(async () => {
  const browser = await chromium.launch({ channel: 'msedge', args: ['--disable-gpu'] });
  const page = await browser.newPage({ baseURL: BASE });
  clip = await recordClip(page);
  await browser.close();
});

async function rainPage(browser: Browser, options: { width: number; height: number; dark: boolean }) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: options.width, height: options.height },
    colorScheme: options.dark ? 'dark' : 'light',
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
    permissions: ['geolocation'],
  });
  await mockServices(context, { weather: forecast({ condition: 'rain' }) });
  await serveClip(context, clip);
  // A fixed motion level: the automatic one is measured after load, and a new level redraws the weather once.
  await context.addInitScript(() => {
    if (!localStorage.getItem('atmos.settings')) localStorage.setItem('atmos.settings', JSON.stringify({ units: 'auto', motion: 'high' }));
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('.atm-art-media video')).toHaveAttribute('data-playing', 'true');
  return page;
}

const pauseButton = (page: Page) => page.getByRole('button', { name: /^(Pause|Play) animations$/ });
const running = (page: Page) =>
  page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').length);

test('nothing_moves_by_itself_when_paused', async ({ browser }) => {
  for (const size of [
    { width: 1366, height: 650 },
    { width: 390, height: 844 },
  ]) {
    for (const dark of [false, true]) {
      const label = `${size.width}x${size.height} ${dark ? 'dark' : 'light'}`;
      const page = await rainPage(browser, { ...size, dark });
      await expect.poll(() => running(page), label).toBeGreaterThan(0);
      const video = page.locator('.atm-art-media video');
      // By keyboard: the mouse never moves, so the parallax has nothing to answer.
      await pauseButton(page).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Play animations' })).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => running(page), label).toBe(0);
      // The same video, kept on its frame rather than removed or reloaded.
      expect(await video.evaluate((v: HTMLVideoElement) => ({ paused: v.paused, shown: v.dataset.playing })), label).toEqual({
        paused: true,
        shown: 'true',
      });
      const first = await page.screenshot();
      await page.waitForTimeout(700);
      const second = await page.screenshot();
      expect(first.equals(second), label).toBe(true);

      // Playing again resumes the same element.
      const handle = await video.elementHandle();
      await page.keyboard.press('Space');
      await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'false');
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused), label).toBe(false);
      expect(await handle!.evaluate((v) => v.isConnected), label).toBe(true);
      await expect.poll(() => running(page), label).toBeGreaterThan(0);
      await page.context().close();
    }
  }
});

test('pause_survives_reload', async ({ browser }) => {
  const page = await rainPage(browser, { width: 1366, height: 650, dark: false });
  await pauseButton(page).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play animations' })).toHaveAttribute('aria-pressed', 'true');
  // Paused before the video came: the poster shows alone.
  await expect(page.locator('.atm-art-media img')).toBeVisible();
  await expect(page.locator('.atm-art-media video')).toHaveCount(0);
  await expect.poll(() => running(page)).toBe(0);
  // The mouse is the person's own movement: the depth still follows it.
  await page.mouse.move(1300, 40);
  await expect
    .poll(() => page.locator('.atm-art').evaluate((art: HTMLElement) => Number(art.style.getPropertyValue('--scene-x'))))
    .toBeGreaterThan(0.5);
  // The same setting in Settings.
  await page.getByRole('button', { name: 'Settings' }).click();
  const box = page.getByRole('checkbox', { name: /^Pause animations/ });
  await expect(box).toBeChecked();
  await box.uncheck();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(pauseButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.atm-art-media video')).toHaveAttribute('data-playing', 'true');
  await page.context().close();
});
