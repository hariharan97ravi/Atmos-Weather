import { expect, test, type Page } from '@playwright/test';
import { forecast, mockServices } from './mock';

const SIZES = [
  { name: 'phone 360', width: 360, height: 740 },
  { name: 'tablet 768', width: 768, height: 1024 },
  { name: 'desktop 1280', width: 1280, height: 800 },
  { name: 'fold, folded', width: 344, height: 882 },
  { name: 'fold, unfolded', width: 884, height: 1104 },
  { name: 'dual screen, spanned', width: 1114, height: 705 },
];

const temperature = (page: Page) => page.locator('.atm-hero-temp');

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test('no_horizontal_scroll_at_360_768_1280_and_fold_sizes', async ({ page, context }) => {
  await mockServices(context);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(temperature(page)).toHaveText('21°');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    expect(await horizontalOverflow(page), `home at ${size.name}`).toBeLessThanOrEqual(0);

    // Every button and link a thumb can reach is at least 44px tall.
    const small = await page.$$eval('button:visible, a:visible', (els) =>
      els.filter((el) => el.getBoundingClientRect().height < 44 && !el.closest('.atm-footer p')).map((el) => el.textContent),
    );
    expect(small, `touch targets at ${size.name}`).toEqual([]);

    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(await horizontalOverflow(page), `settings at ${size.name}`).toBeLessThanOrEqual(0);

    await page.goto('/search');
    await expect(page.getByRole('dialog', { name: 'Search places' })).toBeVisible();
    expect(await horizontalOverflow(page), `search at ${size.name}`).toBeLessThanOrEqual(0);
  }
});

test('foldable_split_puts_every_card_on_one_side_of_the_fold', async ({ page, context }) => {
  await mockServices(context);
  await page.setViewportSize({ width: 1114, height: 705 });
  const cdp = await context.newCDPSession(page);
  // A vertical hinge 34px wide in the middle, as on a dual-screen device.
  const hinge = { left: 540, right: 574 };
  const metrics = { width: 1114, height: 705, deviceScaleFactor: 1, mobile: false };
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      ...metrics,
      displayFeature: { orientation: 'vertical', offset: hinge.left, maskLength: hinge.right - hinge.left },
    });
  } catch {
    test.skip(true, 'This browser cannot emulate a fold');
  }
  await page.goto('/');
  await expect(temperature(page)).toHaveText('21°');
  const segments = await page.evaluate(() => matchMedia('(horizontal-viewport-segments: 2)').matches);
  test.skip(!segments, 'The fold override did not reach the viewport segment media query');

  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'foldable-split');
  const boxes = await page.$$eval('.atm-card, .atm-hero, .atm-toolbar, .atm-footer', (els) =>
    els.map((el) => {
      const { left, right } = el.getBoundingClientRect();
      return { left, right };
    }),
  );
  expect(boxes.length).toBeGreaterThan(12);
  for (const box of boxes) {
    const crosses = box.left < hinge.right && box.right > hinge.left;
    expect(crosses, JSON.stringify(box)).toBe(false);
  }
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // Folding back to one screen switches the layout live.
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'desktop');
});

test('offline_shows_last_forecast', async ({ page, context }) => {
  const calls = await mockServices(context);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paris');
  await expect(temperature(page)).toHaveText('21°');
  // Our API only ever sees the rounded cell; the exact position goes to BigDataCloud alone.
  for (const url of calls.api.filter((u) => u.pathname !== '/api/v1/places/search')) {
    expect(url.searchParams.get('lat')).toBe('48.9');
    expect(url.searchParams.get('lon')).toBe('2.3');
  }
  expect(calls.reverse[0]?.searchParams.get('latitude')).toBe('48.8584');

  // Wait until the service worker controls the page, so the shell is cached.
  await page.waitForFunction(async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null;
  });

  await context.setOffline(true);
  // Routes still answer while offline, so the mocks are replaced with failures too.
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paris');
  await expect(temperature(page)).toHaveText('21°');
  await expect(page.locator('.atm-hero-note')).toContainText('Updated');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  await context.setOffline(false);
});

test('service_worker_precaches_the_shell_but_no_api_or_animation_player', async ({ request }) => {
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).toContain('index.html');
  expect(sw).not.toMatch(/lottie/i);
  expect(sw).not.toMatch(/bigdatacloud|api\.example\.com|api\/v1/i);
  // Exactly one route: the navigation fallback. Nothing is cached at runtime.
  expect(sw.match(/registerRoute\(/g)).toHaveLength(1);

  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    name: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };
  expect(manifest.name).toBe('Atmos');
  expect(manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  for (const src of [...manifest.icons.map((icon) => icon.src), 'apple-touch-icon.png', 'icon.svg']) {
    expect((await request.get(`/${src}`)).ok(), src).toBe(true);
  }
});

test('denied_location_opens_search_and_search_works', async ({ browser }) => {
  const context = await browser.newContext({ permissions: [], locale: 'en-GB' });
  await mockServices(context, { places: [{ name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.75, lon: 4.85 }] });
  const page = await context.newPage();
  // Deny instead of waiting on a prompt nobody answers.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
  });
  await page.goto('/');
  await expect(page).toHaveURL(/\/search$/);
  const sheet = page.getByRole('dialog', { name: 'Search places' });
  await expect(sheet.getByText(/Location is off/)).toBeVisible();
  await sheet.getByLabel('Search for a city').fill('Lyon');
  await sheet.getByRole('button', { name: /^Lyon/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lyon');
  await expect(temperature(page)).toHaveText('21°');
  await context.close();
});

test('back_button_and_unknown_paths', async ({ page, context }) => {
  await mockServices(context, { weather: forecast({ condition: 'rain' }) });
  await page.goto('/somewhere/else');
  await expect(page).toHaveURL(/\/$/);
  await expect(temperature(page)).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(temperature(page)).toBeVisible();
});
