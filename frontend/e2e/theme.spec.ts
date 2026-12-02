/** What the theme draws: the UV ring's fill at any size, and text that grows with browser zoom and default font size. */
import { expect, test, type Page } from '@playwright/test';
import { forecast, mockServices } from './mock';

const withUv = (uv: number) => {
  const weather = forecast();
  return { ...weather, current: { ...weather.current, uv_index: uv } };
};

/** Share of the ring, sampled at 720 angles along its stroke, that is painted in the sun colour. */
async function ringShare(page: Page): Promise<number> {
  const ring = page.locator('[data-tile="uv"] .atm-uv svg').first();
  const box = (await ring.boundingBox())!;
  const shot = await page.screenshot({ clip: box });
  return page.evaluate(
    async ({ data }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const sun = getComputedStyle(document.querySelector('.atm-uv-arc')!).stroke.match(/\d+/g)!.map(Number);
      // The stroke's middle sits at radius 46 of a 100-unit square.
      const radius = (image.width / 2) * 0.92;
      let lit = 0;
      for (let i = 0; i < 720; i++) {
        const angle = (i / 720) * 2 * Math.PI;
        const x = Math.round(image.width / 2 + radius * Math.cos(angle));
        const y = Math.round(image.height / 2 + radius * Math.sin(angle));
        const [r, g, b] = context.getImageData(x, y, 1, 1).data;
        if (Math.abs(r! - sun[0]!) + Math.abs(g! - sun[1]!) + Math.abs(b! - sun[2]!) < 60) lit++;
      }
      return lit / 720;
    },
    { data: shot.toString('base64') },
  );
}

test('uv_ring_fill_matches_the_uv_share_at_every_size', async ({ browser }) => {
  for (const size of [
    { width: 1366, height: 650 },
    { width: 1920, height: 960 },
    { width: 2560, height: 1440 },
  ]) {
    for (const [uv, share] of [
      [4, 4 / 11],
      [0, 0],
      [12, 1],
    ] as const) {
      // Reduced motion: no entrance and no pulse, so the screenshot is the final picture.
      const context = await browser.newContext({ viewport: size, colorScheme: 'light', reducedMotion: 'reduce' });
      await mockServices(context, { weather: withUv(uv) });
      const page = await context.newPage();
      await page.goto('/');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      if (uv === 0) {
        await expect(page.locator('.atm-uv-arc')).toHaveCount(0);
      } else {
        // Round caps add a little at each end.
        expect(Math.abs((await ringShare(page)) - share), `UV ${uv} at ${size.width}x${size.height}`).toBeLessThan(0.04);
      }
      await context.close();
    }
  }
});

/** The rendered size, in device pixels, of each kind of dashboard text. */
const TEXT = [
  '.atm-hero-temp',
  '.atm-hero-place',
  '[data-tile="wind"] .atm-value',
  '[data-tile="wind"] h2',
  '[data-tile="wind"] .atm-note',
  '[data-tile="sun"] .atm-value-small',
  '.atm-hours .atm-temp',
  '.atm-day',
  '.atm-footer',
];

async function textSizes(browser: import('@playwright/test').Browser, size: { width: number; height: number }, zoom: number, font: number) {
  // Browser zoom: the same window holds fewer, larger CSS pixels.
  const context = await browser.newContext({
    viewport: { width: Math.round(size.width / zoom), height: Math.round(size.height / zoom) },
    deviceScaleFactor: zoom,
  });
  await mockServices(context);
  const page = await context.newPage();
  // The browser's default font size setting.
  await page.addInitScript((px) => {
    document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('font-size', `${px}px`));
  }, font);
  await page.goto('/');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  const sizes = await page.evaluate(
    (selectors) => selectors.map((s) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize)),
    TEXT,
  );
  await context.close();
  return sizes.map((px) => px * zoom);
}

test('text_grows_with_browser_zoom_and_default_font_size', async ({ browser }) => {
  // Twelve page loads.
  test.setTimeout(120_000);
  for (const size of [
    { width: 1920, height: 960 },
    { width: 1366, height: 650 },
  ]) {
    const base = await textSizes(browser, size, 1, 16);
    const steps = [
      ...[1.25, 1.5, 1.75].map((zoom) => ({ label: `zoom ${zoom * 100}%`, zoom, font: 16, factor: zoom })),
      ...[20, 24].map((font) => ({ label: `default font ${font}px`, zoom: 1, font, factor: font / 16 })),
    ];
    let previousZoom = base;
    for (const step of steps) {
      const sizes = await textSizes(browser, size, step.zoom, step.font);
      for (const [i, selector] of TEXT.entries()) {
        const where = `${selector} at ${size.width}x${size.height}, ${step.label}`;
        const growth = sizes[i]! / base[i]!;
        // The display temperature's size is partly the panel's; everything else follows the setting closely.
        expect(growth, where).toBeGreaterThanOrEqual(step.factor * (i === 0 ? 0.75 : 0.85));
        if (step.font === 16) expect(sizes[i]!, `${where}: larger than the zoom step before`).toBeGreaterThan(previousZoom[i]!);
      }
      if (step.font === 16) previousZoom = sizes;
    }
  }
});
