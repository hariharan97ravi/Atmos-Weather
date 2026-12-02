/** Review screenshots, not assertions: `npx playwright test --project=shots`. */
import { writeFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { forecast, mockServices, type MockOptions } from './mock';

const OUT = '../.superpowers/sdd/atmos-prp/shots/task13';

const VIEWPORTS = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
};

async function open(browser: Browser, size: { width: number; height: number }, scheme: 'light' | 'dark', mock: MockOptions) {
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

async function settle(page: Page) {
  // Card and scene entrances finish within about a second and a half.
  await page.waitForTimeout(1800);
}

for (const [name, size] of Object.entries(VIEWPORTS)) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`home ${name} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme, {});
      await page.goto('/');
      await expect(page.locator('.atm-hero-temp')).toHaveText('21°');
      await settle(page);
      await page.screenshot({ path: `${OUT}/home-${name}-${scheme}.png` });
      await page.screenshot({ path: `${OUT}/home-${name}-${scheme}-full.png`, fullPage: true });
      await context.close();
    });
  }
}

const STATES: [string, MockOptions][] = [
  ['night', { weather: forecast({ isDay: false, temp: 9 }) }],
  ['snow', { weather: forecast({ condition: 'snow', temp: -2 }) }],
  ['fog', { weather: forecast({ condition: 'fog', temp: 6 }) }],
  ['rain', { weather: forecast({ condition: 'rain', temp: 13 }) }],
  ['stale', { weather: forecast({ age: 38, stale: true }) }],
  ['old', { weather: forecast({ age: 27 * 60, stale: true }) }],
  ['error', { weather: 'error' }],
];

for (const [state, mock] of STATES) {
  test(`state ${state}`, async ({ browser }) => {
    const { context, page } = await open(browser, VIEWPORTS.phone, 'light', mock);
    await page.goto('/');
    await expect(page.locator(state === 'error' ? '.atm-hero-action' : '.atm-hero-temp')).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${OUT}/state-${state}-phone.png` });
    await context.close();
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`search and settings ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, VIEWPORTS.phone, scheme, {
      places: [{ name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.75, lon: 4.85 }],
    });
    await page.goto('/');
    await expect(page.locator('.atm-hero-temp')).toBeVisible();
    await page.getByRole('button', { name: 'Search places' }).click();
    await page.getByLabel('Search for a city').fill('Lyon');
    await expect(page.getByRole('button', { name: /^Lyon/ })).toBeVisible();
    await page.screenshot({ path: `${OUT}/search-phone-${scheme}.png` });
    await page.getByRole('button', { name: /^Lyon/ }).click();
    await page.getByRole('button', { name: 'Search places' }).click();
    await page.screenshot({ path: `${OUT}/search-saved-phone-${scheme}.png` });
    await page.goto('/settings');
    await page.screenshot({ path: `${OUT}/settings-phone-${scheme}.png`, fullPage: true });
    await page.setViewportSize(VIEWPORTS.desktop);
    await page.goto('/search');
    await page.screenshot({ path: `${OUT}/search-desktop-${scheme}.png` });
    await context.close();
  });
}

test('foldable split', async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1114, height: 705 }, 'light', {});
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1114,
    height: 705,
    deviceScaleFactor: 1,
    mobile: false,
    displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 },
  });
  await page.goto('/');
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
  await settle(page);
  // Straight from the browser: page.screenshot() resets the emulated metrics, and with them the fold.
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${OUT}/fold-split-light.png`, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  await context.close();
});

test('no location', async ({ browser }) => {
  const { context, page } = await open(browser, VIEWPORTS.phone, 'light', {});
  await context.clearPermissions();
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
  });
  await page.goto('/');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: `${OUT}/denied-search-phone.png` });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.screenshot({ path: `${OUT}/denied-home-phone.png` });
  await context.close();
});

test('allow motion button on an iPhone-like phone', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: VIEWPORTS.phone,
    isMobile: true,
    hasTouch: true,
    geolocation: { latitude: 48.8584, longitude: 2.2945 },
    permissions: ['geolocation'],
  });
  await mockServices(context, {});
  const page = await context.newPage();
  // iOS asks for motion permission from a tap; Chromium has no such call, so this stands in for it.
  await page.addInitScript(() => {
    Object.assign(DeviceOrientationEvent, { requestPermission: () => Promise.resolve('granted') });
  });
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Allow motion' });
  await expect(button).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${OUT}/allow-motion-phone.png` });
  await button.click();
  await expect(button).toBeHidden();
  await context.close();
});

test('desktop and fold with reduced motion', async ({ browser }) => {
  const { context, page } = await open(browser, VIEWPORTS.desktop, 'light', {});
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.atm-hero-temp')).toHaveText('21°');
  await settle(page);
  await page.screenshot({ path: `${OUT}/home-desktop-reduced-motion.png` });
  await page.locator('.atm-footer').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/home-desktop-reduced-motion-footer.png` });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1114,
    height: 705,
    deviceScaleFactor: 1,
    mobile: false,
    displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 },
  });
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${OUT}/fold-split-reduced-motion.png`, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  await context.close();
});

for (const size of [
  { width: 1024, height: 620 },
  { width: 1366, height: 650 },
  { width: 1920, height: 960 },
]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`grid ${size.width}x${size.height} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme, {});
      await page.goto('/');
      await expect(page.locator('.atm-hero-temp')).toHaveText('21°');
      await settle(page);
      await page.screenshot({ path: `../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task1/${size.width}x${size.height}-${scheme}.png` });
      await context.close();
    });
  }
}

test('grid 1024x620 light, text at 150%', async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1024, height: 620 }, 'light', {});
  await page.goto('/');
  await expect(page.locator('.atm-hero-temp')).toHaveText('21°');
  await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
  await settle(page);
  await page.screenshot({ path: '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task1/1024x620-light-text150-full.png', fullPage: true });
  await context.close();
});

const TASK2 = '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task2';
const SKIES: [string, MockOptions][] = [
  ['', {}],
  ['-snow', { weather: forecast({ condition: 'snow', temp: -2 }) }],
  ['-fog', { weather: forecast({ condition: 'fog', temp: 6 }) }],
  ['-night', { weather: forecast({ isDay: false, temp: 9 }) }],
];
const TASK2_SIZES = [
  { width: 1366, height: 650, skies: SKIES },
  { width: 1024, height: 620, skies: SKIES.slice(0, 1) },
  { width: 1920, height: 960, skies: SKIES.slice(0, 1) },
];

for (const { width, height, skies } of TASK2_SIZES) {
  for (const [sky, mock] of skies) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`task2 ${width}x${height}${sky} ${scheme}`, async ({ browser }) => {
        const { context, page } = await open(browser, { width, height }, scheme, mock);
        await page.goto('/');
        await expect(page.locator('.atm-card')).toHaveCount(11);
        await settle(page);
        await page.screenshot({ path: `${TASK2}/${width}x${height}${sky}-${scheme}.png` });
        await context.close();
      });
    }
  }
}

test('task2 long name, unhealthy air and imperial units', async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1024, height: 620 }, 'light', {
    placeName: 'Saint-Martin-de-Belleville-les-Trois-Vallées sur la Montagne',
    air: { aqi: 130, main_pollutant: 'pm2_5' },
  });
  await context.addInitScript(() => localStorage.setItem('atmos.settings', JSON.stringify({ units: 'imperial', motion: 'auto' })));
  await page.goto('/');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  await settle(page);
  await page.screenshot({ path: `${TASK2}/1024x620-long-imperial-light.png` });
  await context.close();
});

test('task2 saved forecast over two days old', async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1024, height: 620 }, 'dark', {
    weather: forecast({ age: 50 * 60, stale: true }),
  });
  await page.goto('/');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  await settle(page);
  await page.screenshot({ path: `${TASK2}/1024x620-old-dark.png` });
  await context.close();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`task2 search sheet and settings ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1366, height: 650 }, scheme, {
      places: [{ name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.75, lon: 4.85 }],
    });
    await page.goto('/');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    await page.getByRole('button', { name: 'Search places' }).click();
    await page.getByLabel('Search for a city').fill('Lyon');
    await expect(page.getByRole('button', { name: /^Lyon/ })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${TASK2}/search-1366x650-${scheme}.png` });
    await page.goto('/settings');
    await page.screenshot({ path: `${TASK2}/settings-1366x650-${scheme}.png` });
    await context.close();
  });
}

const TASK3 = '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task3';
const NULL_HOURS = { ...forecast(), hourly: forecast().hourly.map(() => ({ time: null, temp: null, condition: null, is_day: null, precip_probability: null })) };
const TASK3_CASES: [string, { width: number; height: number }, MockOptions][] = [
  ['1366x650', { width: 1366, height: 650 }, {}],
  ['1366x650-rain', { width: 1366, height: 650 }, { weather: forecast({ condition: 'rain', temp: 13 }) }],
  ['1366x650-night', { width: 1366, height: 650 }, { weather: forecast({ isDay: false, temp: 9 }) }],
  ['1024x620', { width: 1024, height: 620 }, {}],
  ['1920x960', { width: 1920, height: 960 }, {}],
  ['1366x650-null-hours', { width: 1366, height: 650 }, { weather: NULL_HOURS as unknown as ReturnType<typeof forecast> }],
  ['1366x650-old', { width: 1366, height: 650 }, { weather: forecast({ age: 50 * 60, stale: true }) }],
];

for (const [name, size, mock] of TASK3_CASES) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`task3 ${name} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme, mock);
      await page.goto('/');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      await settle(page);
      await page.screenshot({ path: `${TASK3}/${name}-${scheme}.png` });
      await context.close();
    });
  }
}

const TASK4 = '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task4';
const MOODS: [string, MockOptions][] = [
  ['sunny', {}],
  ['rain', { weather: forecast({ condition: 'rain', temp: 13 }) }],
  ['window', { weather: forecast({ condition: 'thunderstorm', temp: 17 }) }],
  ['night', { weather: forecast({ isDay: false, temp: 9 }) }],
  ['idle', { weather: forecast({ condition: 'cloudy', temp: 15 }) }],
];
const TASK4_CASES: [string, { width: number; height: number }, MockOptions][] = [
  ...MOODS.map(([mood, mock]): [string, { width: number; height: number }, MockOptions] => [`1366x650-${mood}`, { width: 1366, height: 650 }, mock]),
  ['1024x620-sunny', { width: 1024, height: 620 }, {}],
  ['1920x960-sunny', { width: 1920, height: 960 }, {}],
  ['1024x620-stale', { width: 1024, height: 620 }, { weather: forecast({ age: 50 * 60, stale: true }) }],
  ['1024x620-long-name', { width: 1024, height: 620 }, { placeName: 'Saint-Martin-de-Belleville-les-Trois-Vallées sur la Montagne' }],
  ['1366x650-error', { width: 1366, height: 650 }, { weather: 'error' }],
];

for (const [name, size, mock] of TASK4_CASES) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`task4 ${name} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme, mock);
      await page.goto('/');
      await expect(page.locator(mock.weather === 'error' ? '.atm-hero-action' : '.atm-hero-temp')).toBeVisible();
      await settle(page);
      await page.screenshot({ path: `${TASK4}/${name}-${scheme}.png` });
      await context.close();
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`task4 loading ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1366, height: 650 }, scheme, {});
    // The forecast never arrives.
    await context.route('https://api.example.com/api/v1/weather**', () => undefined);
    await page.goto('/');
    await expect(page.getByText('Loading the forecast…')).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${TASK4}/1366x650-loading-${scheme}.png` });
    await context.close();
  });

  test(`task4 no place ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1024, height: 620 }, scheme, {});
    await context.clearPermissions();
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (_ok, fail) =>
        fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
    });
    await page.goto('/');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: 'Use my location' })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${TASK4}/1024x620-no-place-${scheme}.png` });
    await context.close();
  });
}

const TASK6 = '../.superpowers/sdd/2026-12-01-atmos-redesign/shots/task6';
const TASK6_SIZES = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 820, height: 1180 },
  { width: 844, height: 390 },
];

/** Shows page k by its dot, once the scroller rests there. */
async function showPage(page: Page, k: number) {
  const dot = page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /^Page / }).nth(k);
  await dot.click();
  await expect(dot).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(400);
}

for (const size of TASK6_SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`task6 ${size.width}x${size.height} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, size, scheme, {});
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      await settle(page);
      const count = await page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /^Page / }).count();
      // A portrait tablet shows the art above three pages; number them as the phone does.
      const first = count === 3 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        await showPage(page, k);
        await page.screenshot({ path: `${TASK6}/${size.width}x${size.height}-page${k + first}-${scheme}.png`, fullPage: true });
      }
      await context.close();
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`task6 fold ${scheme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width: 1114, height: 705 }, scheme, {});
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1114,
      height: 705,
      deviceScaleFactor: 1,
      mobile: false,
      displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 },
    });
    await page.goto('/');
    await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
    await settle(page);
    for (let k = 0; k < 3; k++) {
      await showPage(page, k);
      // Straight from the browser: page.screenshot() resets the emulated metrics, and with them the fold.
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(`${TASK6}/1114x705-fold-page${k + 2}-${scheme}.png`, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    }
    await context.close();
  });

  for (const state of ['loading', 'error', 'no-place'] as const) {
    test(`task6 ${state} ${scheme}`, async ({ browser }) => {
      const { context, page } = await open(browser, { width: 390, height: 844 }, scheme, state === 'error' ? { weather: 'error' } : {});
      if (state === 'loading') await context.route('https://api.example.com/api/v1/weather**', () => undefined);
      if (state === 'no-place') {
        await context.clearPermissions();
        await page.addInitScript(() => {
          navigator.geolocation.getCurrentPosition = (_ok, fail) =>
            fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
        });
      }
      await page.goto('/');
      if (state === 'no-place') await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
      await expect(page.locator('.atm-hero-message')).toBeVisible();
      await settle(page);
      await page.screenshot({ path: `${TASK6}/390x844-page1-${state}-${scheme}.png` });
      await context.close();
    });
  }
}
