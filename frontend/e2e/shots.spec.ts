/**
 * Review screenshots, not assertions: `npx playwright test --project=shots`.
 * Every call is mocked (see mock.ts). Pictures go to the final review folder, with an index.html gallery.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { forecast, mockServices, type MockOptions } from './mock';

const OUT = '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/final';
const SCHEMES = ['light', 'dark'] as const;
type Scheme = (typeof SCHEMES)[number];
interface Size { width: number; height: number }

/** Every picture the run makes, in gallery order. */
const gallery: { file: string; caption: string; group: string }[] = [];
const note = (group: string, file: string, caption: string) => gallery.push({ group, file, caption });
const pic = (file: string) => `${OUT}/${file}`;

const FOLD = { orientation: 'vertical', offset: 540, maskLength: 34 } as const;
const NO_PLACE_SCRIPT = () => {
  navigator.geolocation.getCurrentPosition = (_ok, fail) =>
    fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
};

async function open(browser: Browser, size: Size, scheme: Scheme, mock: MockOptions = {}) {
  const context = await browser.newContext({
    viewport: size,
    colorScheme: scheme,
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
    permissions: ['geolocation'],
    locale: 'en-GB',
    timezoneId: 'Europe/Paris',
  });
  await mockServices(context, mock);
  return { context, page: await context.newPage() };
}

// Card and scene entrances finish within about a second and a half.
const settle = (page: Page) => page.waitForTimeout(1800);

const ready = (page: Page, mock: MockOptions = {}) =>
  expect(page.locator(mock.weather === 'error' ? '.atm-hero-action' : '.atm-hero-temp')).toBeVisible();

const pageDots = (page: Page) => page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /^Page / });

/** Shows page k by its dot, once the scroller rests there. */
async function showPage(page: Page, k: number) {
  const dot = pageDots(page).nth(k);
  await dot.click();
  await expect(dot).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(400);
}

/** Straight from the browser: page.screenshot() resets emulated metrics, and with them the fold. */
async function foldShot(page: Page, file: string) {
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(pic(file), Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
}

test.beforeAll(async () => {
  await mkdir(OUT, { recursive: true });
});

const GRID: [string, string, MockOptions][] = [
  ['clear', 'Clear day', {}],
  ['rain', 'Rain', { weather: forecast({ condition: 'rain', temp: 13 }) }],
  ['snow', 'Snow', { weather: forecast({ condition: 'snow', temp: -2 }) }],
  ['night', 'Night', { weather: forecast({ isDay: false, temp: 9 }) }],
  ['stale', 'Saved forecast with the stale note', { weather: forecast({ age: 38, stale: true }) }],
  ['error', 'Forecast failed to load', { weather: 'error' }],
];

for (const [key, label, mock] of GRID) {
  for (const scheme of SCHEMES) {
    const file = `grid-1366x650-${key}-${scheme}.png`;
    note('Grid, 1366x650', file, `${label}, ${scheme}`);
    test(`grid 1366x650 ${key} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, { width: 1366, height: 650 }, scheme, mock);
      await page.goto('/');
      await ready(page, mock);
      await settle(page);
      await page.screenshot({ path: pic(file) });
      await context.close();
    });
  }
}

for (const scheme of SCHEMES) {
  const file = `grid-1366x650-no-place-${scheme}.png`;
  note('Grid, 1366x650', file, `No place chosen, ${scheme}`);
  test(`grid 1366x650 no place ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1366, height: 650 }, scheme);
    await context.clearPermissions();
    await page.addInitScript(NO_PLACE_SCRIPT);
    await page.goto('/');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: 'Use my location' })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: pic(file) });
    await context.close();
  });
}

for (const size of [
  { width: 1024, height: 620 },
  { width: 1920, height: 960 },
]) {
  for (const scheme of SCHEMES) {
    const file = `grid-${size.width}x${size.height}-clear-${scheme}.png`;
    note(`Grid, ${size.width}x${size.height}`, file, `Clear day, ${scheme}`);
    test(`grid ${size.width}x${size.height} clear ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme);
      await page.goto('/');
      await ready(page);
      await settle(page);
      await page.screenshot({ path: pic(file) });
      await context.close();
    });
  }
}

// Phone pages 1 to 4 (the art and hero first).
for (const scheme of SCHEMES) {
  for (let k = 0; k < 4; k++) note('Phone, 390x844', `phone-page${k + 1}-${scheme}.png`, `Page ${k + 1}, ${scheme}`);
  test(`phone pages ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 390, height: 844 }, scheme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    await settle(page);
    expect(await pageDots(page).count()).toBe(4);
    for (let k = 0; k < 4; k++) {
      await showPage(page, k);
      await page.screenshot({ path: pic(`phone-page${k + 1}-${scheme}.png`) });
    }
    await context.close();
  });
}

// A portrait tablet shows the art above three pages; number them as the phone does.
for (const scheme of SCHEMES) {
  for (let k = 2; k <= 4; k++) note('Tablet, 820x1180', `tablet-page${k}-${scheme}.png`, `Page ${k}, ${scheme}`);
  test(`tablet pages ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 820, height: 1180 }, scheme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    await settle(page);
    const count = await pageDots(page).count();
    for (let k = 0; k < count; k++) {
      await showPage(page, k);
      await page.screenshot({ path: pic(`tablet-page${k + 2}-${scheme}.png`) });
    }
    await context.close();
  });
}

for (const scheme of SCHEMES) {
  const count = 4;
  for (let k = 1; k <= count; k++) note('Landscape phone, 844x390', `landscape-844x390-page${k}-${scheme}.png`, `Page ${k}, ${scheme}`);
  test(`landscape phone ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 844, height: 390 }, scheme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    await settle(page);
    const found = await pageDots(page).count();
    for (let k = 0; k < found; k++) {
      await showPage(page, k);
      // This short screen scrolls (the no-scroll promise starts at 1024x620); the whole page is shown.
      await page.screenshot({ path: pic(`landscape-844x390-page${k + 1}-${scheme}.png`), fullPage: true });
    }
    await context.close();
  });
}

for (const scheme of SCHEMES) {
  for (let k = 2; k <= 4; k++) note('Fold, 1114x705 with a 34px hinge', `fold-page${k}-${scheme}.png`, `Page ${k}, ${scheme}`);
  test(`fold ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1114, height: 705 }, scheme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1114, height: 705, deviceScaleFactor: 1, mobile: false, displayFeature: FOLD,
    });
    await page.goto('/');
    await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
    await settle(page);
    for (let k = 0; k < 3; k++) {
      await showPage(page, k);
      await foldShot(page, `fold-page${k + 2}-${scheme}.png`);
    }
    await context.close();
  });
}

note('Paused', 'paused-1366x650-rain-light.png', 'Rain with "Pause animations" on: nothing moves by itself');
test('paused', async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1366, height: 650 }, 'light', { weather: forecast({ condition: 'rain', temp: 13 }) });
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause animations', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await settle(page);
  await page.screenshot({ path: pic('paused-1366x650-rain-light.png') });
  await context.close();
});

for (const scheme of SCHEMES) {
  note('Settings', `settings-1366x650-${scheme}.png`, `Settings, ${scheme}`);
  test(`settings ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1366, height: 650 }, scheme);
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('checkbox', { name: /^Pause animations/ })).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: pic(`settings-1366x650-${scheme}.png`) });
    await context.close();
  });
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

// Last: writes the gallery from the list above.
test('gallery', async () => {
  const groups = [...new Set(gallery.map((g) => g.group))];
  const body = groups
    .map(
      (group) =>
        `<section><h2>${escape(group)}</h2><div class="row">${gallery
          .filter((g) => g.group === group)
          .map((g) => `<figure><a href="${g.file}"><img loading="lazy" src="${g.file}" alt="${escape(`${group}: ${g.caption}`)}"></a><figcaption>${escape(g.caption)}<br><code>${g.file}</code></figcaption></figure>`)
          .join('')}</div></section>`,
    )
    .join('\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Atmos redesign screenshots</title><style>
body{font:15px/1.4 system-ui,sans-serif;margin:0;padding:24px;background:#eef1f5;color:#1c2330}
h1{margin:0 0 4px}h2{margin:32px 0 12px;border-bottom:1px solid #b8c0cc;padding-bottom:4px}
.row{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}
figure{margin:0;background:#fff;padding:8px;border-radius:8px;box-shadow:0 1px 4px #0003;max-width:min(100%,640px)}
img{display:block;max-width:100%;height:auto;max-height:480px;width:auto}
figcaption{margin-top:6px;font-size:13px}code{color:#667}
</style></head><body><h1>Atmos redesign: final screenshots</h1><p>${gallery.length} pictures. Click one for full size.</p>
${body}</body></html>`;
  await writeFile(pic('index.html'), html);
});
