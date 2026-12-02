import { expect, test, type CDPSession, type Page } from '@playwright/test';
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

test('nothing_crosses_the_fold', async ({ page, context }) => {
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

  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
  // The art on the first segment; the three tile pages swipe on the second, one at a time.
  const dots = page.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /^Page / });
  await expect(dots).toHaveCount(3);
  const cards = [4, 1, 6];
  for (let k = 0; k < 3; k++) {
    await dots.nth(k).click();
    await expect(dots.nth(k)).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => page.locator('.atm-pages').evaluate((el, at) => Math.abs(el.scrollLeft - at * el.clientWidth), k)).toBeLessThan(1);
    // What shows of each: cards on the other pages are clipped by the pages' scroller, so only its visible part counts.
    const boxes = await page.$$eval('.atm-art, .atm-card, .atm-hero, .atm-toolbar, .atm-footer, .atm-pager', (els) =>
      els.flatMap((el) => {
        const { top, bottom, left: start, right: end } = el.getBoundingClientRect();
        const clip = el.closest('.atm-pages')?.getBoundingClientRect();
        const left = Math.max(start, clip?.left ?? -Infinity);
        const right = Math.min(end, clip?.right ?? Infinity);
        return right > left ? [{ left, right, top, bottom, text: el.textContent?.slice(0, 20) }] : [];
      }),
    );
    // The art panel, its hero and toolbar, the footer, the page buttons and exactly this page's cards.
    expect(boxes.length, `page ${k + 1}`).toBe(5 + cards[k]!);
    for (const box of boxes) {
      const crosses = box.left < hinge.right && box.right > hinge.left;
      expect(crosses, `page ${k + 1}: ${JSON.stringify(box)}`).toBe(false);
    }
    // The page shown sits wholly on the second segment, with no page scroll.
    const shown = await page.locator('.atm-page').nth(k).locator('.atm-card').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    );
    expect(shown.length).toBe(cards[k]);
    for (const box of shown) {
      expect(box.left >= hinge.right && box.right <= 1114 && box.top >= 0 && box.bottom <= 705, `page ${k + 1}: ${JSON.stringify(box)}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `page ${k + 1}`).toBeLessThanOrEqual(0);
  }
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // Folding back to one screen switches the layout live.
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'grid');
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

  // The new service worker claims this page straight away (clientsClaim), so the shell is cached and in use.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 10_000 });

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
  // Exactly two routes: the navigation fallback and our own art once viewed. Nothing else is cached at runtime.
  expect(sw.match(/registerRoute\(/g)).toHaveLength(2);
  expect(sw.match(/cacheName:\s*"[^"]+"/g)).toEqual(['cacheName:"atmos-art"']);
  expect(sw).toContain('.startsWith("/art/")');
  // Server paths and art are never answered with the app shell.
  for (const path of ['art', 'api', 'docs', 'openapi', 'health', 'ready']) expect(sw, path).toContain(`/^\\/${path}`);
  // A new version takes over at once (autoUpdate), rather than waiting for every tab to close.
  expect(sw).toContain('skipWaiting()');
  expect(sw).toContain('clientsClaim()');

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

/**
 * Share of an element's box that shows its own (forced magenta) background on screen. A pixel test, because the scene
 * takes no pointer events and so elementFromPoint cannot tell whether it is painted on top.
 */
async function paintedShare(page: Page, cdp: CDPSession, selector: string): Promise<number> {
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  await page.addStyleTag({
    content: `${selector} { background: #ff00ff !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }`,
  });
  const rect = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = Math.max(0, r.top);
    const left = Math.max(0, r.left);
    return { left, top, width: Math.min(innerWidth, r.right) - left, height: Math.min(innerHeight, r.bottom) - top };
  });
  // Straight from the browser, which keeps any emulated fold (page.screenshot resets it).
  const { data } = (await cdp.send('Page.captureScreenshot', { format: 'png' })) as { data: string };
  return page.evaluate(
    async ({ data, rect }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const scale = image.width / innerWidth;
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const box = [rect.left, rect.top, rect.width, rect.height].map((v) => Math.max(1, Math.round(v * scale)));
      const pixels = context.getImageData(box[0]!, box[1]!, box[2]!, box[3]!).data;
      let magenta = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i]! > 220 && pixels[i + 1]! < 50 && pixels[i + 2]! > 220) magenta++;
      }
      return magenta / (pixels.length / 4);
    },
    { data, rect },
  );
}

const PAINT_CASES = [
  { name: 'desktop 1440, reduced motion', fold: false, reducedMotion: 'reduce' as const },
  { name: 'desktop 1440, full motion', fold: false, reducedMotion: 'no-preference' as const },
  { name: 'fold split, reduced motion', fold: true, reducedMotion: 'reduce' as const },
];

for (const paint of PAINT_CASES) {
  test(`scene_never_paints_over_cards_or_attribution (${paint.name})`, async ({ page, context }) => {
    await mockServices(context);
    await page.emulateMedia({ reducedMotion: paint.reducedMotion });
    const cdp = await context.newCDPSession(page);
    if (paint.fold) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1114,
        height: 705,
        deviceScaleFactor: 1,
        mobile: false,
        displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 },
      });
    } else {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.goto('/');
    await expect(temperature(page)).toHaveText('21°');
    if (paint.fold) await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
    for (const selector of ['.atm-footer', '[data-tile="rainFeels"] .atm-card', '.atm-hero']) {
      expect(await paintedShare(page, cdp, selector), `${selector} at ${paint.name}`).toBeGreaterThan(0.5);
    }
  });
}
