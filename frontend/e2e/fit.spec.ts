/** The grid layout fits the screen with no page scroll, and never clips or overlaps tile content to get there. */
import { expect, test, type Page } from '@playwright/test';
import { forecast, mockServices, TEST_NOW, type MockOptions } from './mock';

const SIZES = [
  { width: 1024, height: 620 },
  { width: 1280, height: 640 },
  { width: 1366, height: 650 },
  { width: 1440, height: 780 },
  { width: 1920, height: 960 },
];

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Fit {
  scroll: { width: number; clientWidth: number; height: number; clientHeight: number };
  viewport: { width: number; height: number };
  tiles: { id: string; box: Box }[];
  /** Text outside its tile, or a box whose text overflows it. */
  clipped: string[];
  attribution: Box | null;
  belowFooter: number;
}

/**
 * Measures the page. The only scrolling allowed inside a tile is the hourly strip, sideways: its hours may sit
 * beside the tile, never above or below it. Any other scroll container in a tile counts as clipping.
 */
function measure(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const plain = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY + getComputedStyle(el).overflowX);
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
    const clipped: string[] = [];
    // The card and tile boxes with a curved outline that an element sits in.
    const outlines = (el: Element, tile: Element) => {
      const found: Element[] = [];
      for (let at: Element | null = el; at; at = at.parentElement) {
        if (at.matches('.atm-card, [data-tile]') && getComputedStyle(at).borderTopLeftRadius !== '0px') found.push(at);
        if (at === tile) break;
      }
      return found;
    };
    // Names the first corner whose elliptical curve cuts into the rectangle, if any.
    const cutCorner = (r: DOMRect, outline: Element) => {
      if (r.width === 0) return null;
      const box = outline.getBoundingClientRect();
      const style = getComputedStyle(outline);
      const corners = [
        ['top left', style.borderTopLeftRadius, box.left, box.top, r.left, r.top, 1, 1],
        ['top right', style.borderTopRightRadius, box.right, box.top, r.right, r.top, -1, 1],
        ['bottom left', style.borderBottomLeftRadius, box.left, box.bottom, r.left, r.bottom, 1, -1],
        ['bottom right', style.borderBottomRightRadius, box.right, box.bottom, r.right, r.bottom, -1, -1],
      ] as const;
      for (const [label, radius, cornerX, cornerY, x, y, dx, dy] of corners) {
        const [first = '0px', second = first] = radius.split(' ');
        const size = (value: string, whole: number) => (value.endsWith('%') ? (parseFloat(value) / 100) * whole : parseFloat(value));
        // Radii larger than the box are scaled down by one factor, as the browser does (a pill keeps round ends).
        const [wantX, wantY] = [size(first, box.width), size(second, box.height)];
        const scale = Math.min(1, box.width / (2 * wantX), box.height / (2 * wantY));
        const [rx, ry] = [wantX * scale, wantY * scale];
        if (rx <= 0 || ry <= 0) continue;
        const centreX = cornerX + dx * rx;
        const centreY = cornerY + dy * ry;
        // Only a point in the corner square, beyond the curve's centre, can be cut off.
        const inCorner = (x - centreX) * dx < 0 && (y - centreY) * dy < 0;
        if (inCorner && ((x - centreX) / rx) ** 2 + ((y - centreY) / ry) ** 2 > 1.02) return label;
      }
      return null;
    };
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-tile]')].map((tile) => {
      const box = tile.getBoundingClientRect();
      const inside = (r: DOMRect, sideways: boolean) =>
        r.width === 0 ||
        ((sideways || (r.left >= box.left - 1 && r.right <= box.right + 1)) && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
      const fail = (what: string) => clipped.push(`${tile.dataset.tile}: ${what}`);
      // Screen-reader text is clipped to 1px on purpose.
      for (const el of [tile, ...tile.querySelectorAll('*')].filter((e) => !e.closest('.sr-only'))) {
        const text = !!el.textContent?.trim();
        const strip = el.classList.contains('atm-hours');
        // The strip's own box must sit inside the tile; only what it holds may run past its sides.
        const sideways = !!el.parentElement?.closest('.atm-hours');
        const style = getComputedStyle(el);
        if (scrolls(el) && !strip) fail(`scroll container: ${name(el)}`);
        if (text && !inside(el.getBoundingClientRect(), sideways)) fail(`outside its tile: ${name(el)}`);
        // A long place name may end in an ellipsis after two lines, but only if its full text is its title too.
        const shortened = !!text && el.getAttribute('title') === el.textContent?.trim();
        if (text && !shortened && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1) {
          fail(`overflows (${el.scrollHeight} > ${el.clientHeight}): ${name(el)}`);
        }
        if (text && !strip && style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) {
          fail(`cut off sideways (${el.scrollWidth} > ${el.clientWidth}): ${name(el)}`);
        }
        for (const node of el.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
          if (parseFloat(style.fontSize) < 12) fail(`text under 12px (${style.fontSize}): "${node.textContent.trim()}"`);
          const range = document.createRange();
          range.selectNodeContents(node);
          if (!inside(range.getBoundingClientRect(), sideways)) fail(`text outside: "${node.textContent.trim()}"`);
          // Round, pill and rounded outlines: every line of text stays inside the curve of each shape around it.
          if (sideways) continue;
          for (const line of range.getClientRects()) {
            for (const outline of outlines(el, tile)) {
              const corner = cutCorner(line, outline);
              if (corner) fail(`cut by the ${corner} curve of ${name(outline)}: "${node.textContent.trim()}"`);
            }
          }
        }
      }
      return { id: tile.dataset.tile ?? '', box: plain(box) };
    });
    const link = document.querySelector('a[href="https://open-meteo.com/"]');
    const footer = document.querySelector('.atm-footer');
    const root = document.documentElement;
    return {
      scroll: { width: root.scrollWidth, clientWidth: root.clientWidth, height: root.scrollHeight, clientHeight: root.clientHeight },
      viewport: { width: innerWidth, height: innerHeight },
      tiles,
      clipped,
      attribution: link ? plain(link.getBoundingClientRect()) : null,
      // Room under the footer to the end of the page: the grid's bottom padding.
      belowFooter: footer ? root.scrollHeight - (footer.getBoundingClientRect().bottom + scrollY) : -1,
    };
  });
}

const overlaps = (a: Box, b: Box) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

function expectNoClippingOrOverlap(fit: Fit, label: string) {
  expect(fit.tiles.length, label).toBe(10);
  expect(fit.clipped, label).toEqual([]);
  expect(fit.belowFooter, `${label}: bottom padding`).toBeGreaterThanOrEqual(5);
  for (const [i, a] of fit.tiles.entries()) {
    for (const b of fit.tiles.slice(i + 1)) expect(overlaps(a.box, b.box), `${label}: ${a.id} overlaps ${b.id}`).toBe(false);
  }
}

async function open(page: Page, size: { width: number; height: number }, scheme: 'light' | 'dark') {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/');
  await expect(page.locator('.atm-hero-temp')).toHaveText('21°');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  // Card entrances finish within about a second and a half.
  await page.waitForTimeout(1600);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`grid_needs_no_page_scroll (${scheme})`, async ({ page, context }) => {
    await mockServices(context);
    for (const size of SIZES) {
      const label = `${size.width}x${size.height} ${scheme}`;
      await open(page, size, scheme);
      await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'grid');
      const fit = await measure(page);
      expect(fit.scroll.width, label).toBeLessThanOrEqual(fit.scroll.clientWidth);
      expect(fit.scroll.height, label).toBeLessThanOrEqual(fit.scroll.clientHeight);
      expectNoClippingOrOverlap(fit, label);
      for (const { id, box } of fit.tiles) {
        const inView = box.left >= 0 && box.top >= 0 && box.right <= fit.viewport.width && box.bottom <= fit.viewport.height;
        expect(inView, `${label}: ${id} ${JSON.stringify(box)}`).toBe(true);
      }
      const link = fit.attribution;
      expect(link, label).not.toBeNull();
      expect(link!.top >= 0 && link!.bottom <= fit.viewport.height && link!.left >= 0 && link!.right <= fit.viewport.width, label).toBe(
        true,
      );
    }
  });
}

test('art_edges_never_show_at_full_tilt', async ({ page, context }) => {
  await mockServices(context);
  for (const size of SIZES) {
    await open(page, size, 'light');
    for (const at of [1, -1]) {
      const label = `${size.width}x${size.height} at ${at}`;
      const boxes = await page.evaluate((value) => {
        const art = document.querySelector<HTMLElement>('.atm-art')!;
        // Mouse and tilt never pass +-1; SceneCanvas leaves these alone until the pointer moves.
        art.style.setProperty('--scene-x', String(value));
        art.style.setProperty('--scene-y', String(value));
        const box = (el: Element) => el.getBoundingClientRect().toJSON() as DOMRect;
        // The frame is the picture's clip, just inside the panel's border.
        const frame = art.querySelector('.atm-art-frame')!;
        return { panel: box(frame), back: box(frame.querySelector('.atm-art-back')!), front: box(frame.querySelector('.atm-art-front')!) };
      }, at);
      for (const layer of ['back', 'front'] as const) {
        const b = boxes[layer];
        const covers = b.left <= boxes.panel.left && b.top <= boxes.panel.top && b.right >= boxes.panel.right && b.bottom >= boxes.panel.bottom;
        expect(covers, `${label}: ${layer} ${JSON.stringify(b)} vs ${JSON.stringify(boxes.panel)}`).toBe(true);
      }
    }
  }
});

test('art_text_stays_in_the_top_of_the_panel', async ({ page, context }) => {
  await mockServices(context);
  for (const size of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
      await open(page, size, scheme);
      const { panel, text } = await page.evaluate(() => {
        const art = document.querySelector('.atm-art')!.getBoundingClientRect();
        const top = document.querySelector('.atm-art-top')!;
        // The lowest line of text or button in the panel.
        const bottoms = [...top.querySelectorAll('*')]
          .filter((el) => el.matches('button') || [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
          .map((el) => el.getBoundingClientRect().bottom);
        return { panel: { top: art.top, height: art.height }, text: Math.max(...bottoms) };
      });
      // The lower 60% belongs to the girl and puppy.
      expect(text - panel.top, `${size.width}x${size.height} ${scheme}`).toBeLessThanOrEqual(panel.height * 0.4);
    }
  }
});

test('no_place_buttons_fit_at_1024x620', async ({ page, context }) => {
  await context.clearPermissions();
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
  });
  await mockServices(context);
  for (const scheme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width: 1024, height: 620 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    const search = page.getByRole('button', { name: 'Search for a place' });
    const locate = page.getByRole('button', { name: 'Use my location' });
    await expect(search).toBeVisible();
    const fit = await measure(page);
    expect(fit.scroll.height, scheme).toBeLessThanOrEqual(fit.scroll.clientHeight);
    expect(fit.clipped, scheme).toEqual([]);
    const panel = (await page.locator('.atm-art').boundingBox())!;
    for (const button of [search, locate]) {
      const box = (await button.boundingBox())!;
      expect(box.x >= panel.x && box.x + box.width <= panel.x + panel.width && box.y + box.height <= 620, scheme).toBe(true);
      // Its label fits on the button.
      expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), scheme).toBe(true);
    }
  }
});

const ENLARGED = [
  { width: 1024, height: 620 },
  { width: 1280, height: 640 },
  { width: 1366, height: 650 },
];

test('enlarged_text_scrolls_instead_of_clipping', async ({ page, context }) => {
  await mockServices(context);
  for (const size of ENLARGED) {
    for (const scheme of ['light', 'dark'] as const) {
      await open(page, size, scheme);
      await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
      await page.waitForTimeout(300);
      const label = `${size.width}x${size.height} ${scheme}, text at 150%`;
      const fit = await measure(page);
      expect(fit.scroll.width, label).toBeLessThanOrEqual(fit.scroll.clientWidth);
      expectNoClippingOrOverlap(fit, label);
    }
  }
});

/** The check itself: each way of hiding content to fit is caught. */
const CHEATS = [
  ['a squashed tile that scrolls', "[data-tile='daily'] .atm-card { height: 150px; flex: none; overflow: auto; }"],
  // The strip grows to fill its tile, so the squash must also stop it growing.
  ['a squashed hourly strip', '.atm-hours { height: 30px; flex: none; }'],
  ['text cut off with an ellipsis', "[data-tile='air'] .atm-note { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; width: 40px; }"],
  ['tiny text', "[data-tile='uv'] .atm-note { font-size: 10px; }"],
  ['text pushed out of its tile', "[data-tile='wind'] .atm-value { margin-left: 400px; }"],
  ['text cut by a round outline', "[data-tile='uv'] .atm-card { padding: 0 !important; justify-content: flex-start !important; }"],
] as const;

test('fit_check_catches_hidden_content', async ({ page, context }) => {
  await mockServices(context);
  await open(page, { width: 1366, height: 650 }, 'light');
  expect((await measure(page)).clipped).toEqual([]);
  for (const [cheat, css] of CHEATS) {
    const tag = await page.addStyleTag({ content: css });
    expect((await measure(page)).clipped.length, cheat).toBeGreaterThan(0);
    await tag.evaluate((el) => (el as Element).remove());
  }
});

/** Before the forecast arrives only the art tile shows; the footer must not sit below a stack of empty rows. */
test('footer_follows_the_art_before_data', async ({ page, context, browser }) => {
  await mockServices(context, { weather: 'error' });
  const place = async () => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    return page.evaluate(() => {
      const art = document.querySelector('[data-tile="art"]')!.getBoundingClientRect();
      const footer = document.querySelector('.atm-tile-footer')!.getBoundingClientRect();
      return { art: { top: art.top, bottom: art.bottom }, footer: { top: footer.top, bottom: footer.bottom }, height: innerHeight };
    });
  };
  for (const size of [
    { width: 360, height: 740 },
    { width: 768, height: 1024 },
  ]) {
    await page.setViewportSize(size);
    const { art, footer } = await place();
    expect(footer.top - art.bottom, `pages ${size.width}`).toBeLessThanOrEqual(13);
  }
  await page.setViewportSize({ width: 1366, height: 650 });
  const grid = await place();
  expect(grid.footer.bottom, 'grid').toBeLessThanOrEqual(grid.height);

  // The fold, in each state without a forecast: the art fills the first segment, the footer starts at the top of the second.
  const hinge = { left: 540, right: 574 };
  for (const state of ['loading', 'error', 'no place'] as const) {
    const fold = await browser.newContext({ locale: 'en-GB', permissions: state === 'no place' ? [] : ['geolocation'], geolocation: { latitude: 48.8584, longitude: 2.2945 } });
    await mockServices(fold, state === 'error' ? { weather: 'error' } : {});
    if (state === 'loading') await fold.route('https://api.example.com/api/v1/weather**', () => undefined);
    const tab = await fold.newPage();
    if (state === 'no place') {
      await tab.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (_ok, fail) =>
          fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
      });
    }
    const cdp = await fold.newCDPSession(tab);
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1114,
        height: 705,
        deviceScaleFactor: 1,
        mobile: false,
        displayFeature: { orientation: 'vertical', offset: hinge.left, maskLength: hinge.right - hinge.left },
      });
    } catch {
      test.skip(true, 'This browser cannot emulate a fold');
    }
    await tab.goto('/');
    if (state === 'no place') await tab.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(tab.locator('.atm-hero-message')).toBeVisible();
    await expect(tab.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
    const boxes = await tab.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect;
      return { art: box('[data-tile="art"]'), panel: box('.atm-art'), footer: box('.atm-tile-footer') };
    });
    // The art is the first segment's full height (less its padding), the footer wholly in the second, at its top.
    expect(boxes.panel.height, `fold ${state}`).toBeGreaterThan(600);
    expect(boxes.art.right, `fold ${state}`).toBeLessThanOrEqual(hinge.left);
    expect(boxes.footer.left, `fold ${state}`).toBeGreaterThanOrEqual(hinge.right);
    expect(boxes.footer.top, `fold ${state}`).toBeLessThanOrEqual(boxes.art.top + 1);
    await fold.close();
  }
});

/** The longest realistic strings and the emptiest answers, at the smallest grid and a roomier one. */
const LONG_NAME = 'Saint-Martin-de-Belleville-les-Trois-Vallées sur la Montagne';
const EMPTY = {
  ...forecast(),
  current: Object.fromEntries(Object.keys(forecast().current).map((key) => [key, null])),
  hourly: [],
  daily: [],
};
const NULL_HOUR = { time: null, temp: null, condition: null, is_day: null, precip_probability: null };
const HARD_CASES: [string, MockOptions, string][] = [
  ['long name, AQI 180, imperial', { placeName: LONG_NAME, air: { aqi: 180, main_pollutant: 'pm10' } }, 'Unhealthy'],
  ['longest air label', { placeName: LONG_NAME, air: { aqi: 130, main_pollutant: 'pm2_5' } }, 'Unhealthy for sensitive groups'],
  ['every value missing', { weather: EMPTY as unknown as ReturnType<typeof forecast>, air: { aqi: null, main_pollutant: null } }, '—'],
  ['saved forecast over two days old', { weather: forecast({ age: 50 * 60, stale: true }) }, 'Old forecast'],
  [
    '24 hours of long values',
    {
      weather: {
        ...forecast(),
        hourly: forecast().hourly.map((h, i) => ({ ...h, temp: -38 - (i % 3) * 30, condition: 'thunderstorm', precip_probability: 100 })),
      },
    },
    '-98°',
  ],
  [
    'every hourly value missing',
    { weather: { ...forecast(), hourly: forecast().hourly.map(() => NULL_HOUR) } as unknown as ReturnType<typeof forecast> },
    '—',
  ],
];

// One test per case: all of them in one test needed about the whole 30 s timeout and failed on a slow runner.
for (const [label, mock, expected] of HARD_CASES) {
  test(`long_and_missing_values_fit: ${label}`, async ({ browser }) => {
    expect(LONG_NAME).toHaveLength(60);
    for (const size of [
      { width: 1024, height: 620 },
      { width: 1440, height: 780 },
    ]) {
      const context = await browser.newContext({ viewport: size, colorScheme: 'light' });
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: 48.8584, longitude: 2.2945 });
      await context.addInitScript(() => localStorage.setItem('atmos.settings', JSON.stringify({ units: 'imperial', motion: 'auto' })));
      await mockServices(context, mock);
      const page = await context.newPage();
      await page.goto('/');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      await expect(page.locator('main')).toContainText(expected);
      await page.waitForTimeout(1600);
      const where = `${label} at ${size.width}x${size.height}`;
      if (mock.placeName) {
        // Two lines at most, with the whole name still there for tooltips and screen readers.
        const place = page.locator('#atm-place');
        await expect(place).toHaveText(LONG_NAME);
        await expect(place).toHaveAttribute('title', LONG_NAME);
        const lines = await place.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
        expect(lines, where).toBeLessThanOrEqual(2);
      }
      const fit = await measure(page);
      expect(fit.scroll.width, where).toBeLessThanOrEqual(fit.scroll.clientWidth);
      expect(fit.scroll.height, where).toBeLessThanOrEqual(fit.scroll.clientHeight);
      expectNoClippingOrOverlap(fit, where);
      await context.close();
    }
  });
}

/**
 * A visitor's fallback font can be much wider than ours (DejaVu Sans on a Linux runner, Verdana on Windows).
 * The same checks run with a wide font forced on, plus a little letter-spacing so the width does not depend on which one is installed.
 */
const WIDE_FONT = '* { font-family: "DejaVu Sans", Verdana, sans-serif !important; letter-spacing: 0.02em !important; }';
for (const [label, mock] of [
  ['long name', { placeName: LONG_NAME, air: { aqi: 180, main_pollutant: 'pm10' } }],
  ['longest air label', { placeName: LONG_NAME, air: { aqi: 130, main_pollutant: 'pm2_5' } }],
] as [string, MockOptions][]) {
  test(`wide_font_fits: ${label}`, async ({ page, context }) => {
    await mockServices(context, mock);
    for (const [size, zoom] of [
      [{ width: 1024, height: 620 }, ''],
      [{ width: 1440, height: 780 }, ''],
      [{ width: 1024, height: 620 }, 'html { font-size: 150% !important; }'],
    ] as const) {
      const where = `wide font ${label} at ${size.width}x${size.height}${zoom ? ' text 150%' : ''}`;
      await page.setViewportSize(size);
      await page.goto('/');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      await page.addStyleTag({ content: WIDE_FONT + zoom });
      await page.waitForTimeout(1600);
      const fit = await measure(page);
      expect(fit.scroll.width, where).toBeLessThanOrEqual(fit.scroll.clientWidth);
      if (!zoom) expect(fit.scroll.height, where).toBeLessThanOrEqual(fit.scroll.clientHeight);
      expectNoClippingOrOverlap(fit, where);
    }
  });
}

test('hourly_strip_scrolls_inside_its_tile_by_keyboard', async ({ page, context }) => {
  await mockServices(context);
  for (const scheme of ['light', 'dark'] as const) {
    await open(page, { width: 1366, height: 650 }, scheme);
    const strip = page.getByRole('region', { name: /scrolls sideways/i });
    await expect(strip.locator('li')).toHaveCount(24);
    // The curve is drawn, is hidden from screen readers, and never holds a broken number.
    const curve = page.locator('.atm-curve');
    await expect(curve).toHaveAttribute('aria-hidden', 'true');
    expect(await curve.locator('.atm-curve-line').getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+C/);
    expect(await curve.evaluate((el) => el.outerHTML)).not.toMatch(/NaN|Infinity|undefined/);
    // The current hour has its dot.
    await expect(curve.locator('.atm-curve-now')).toHaveCount(1);
    await strip.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    // The arrow keys alone reach the last hour.
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
    const last = strip.locator('li').last();
    await expect.poll(() =>
      Promise.all([strip.boundingBox(), last.boundingBox()]).then(([s, l]) => !!s && !!l && l.x + l.width <= s.x + s.width + 1),
    ).toBe(true);
    // Only the strip moved, never the page.
    expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  }
});

test('all_ten_days_visible_at_1024x620', async ({ page, context }) => {
  await mockServices(context);
  for (const scheme of ['light', 'dark'] as const) {
    await open(page, { width: 1024, height: 620 }, scheme);
    const rows = page.locator('[data-tile="daily"] li');
    await expect(rows).toHaveCount(10);
    const tile = (await page.locator('[data-tile="daily"]').boundingBox())!;
    for (const box of await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))) {
      expect(box.top, scheme).toBeGreaterThanOrEqual(tile.y - 1);
      expect(box.bottom, scheme).toBeLessThanOrEqual(Math.min(tile.y + tile.height, 620) + 1);
    }
  }
});

/*
 * Swipe pages, below 1024px wide. Each page fits the screen with no page scroll (phones in portrait, portrait
 * tablets); a landscape phone or large text may scroll down, but nothing is clipped. The same measure() applies.
 */
const pager = (page: Page) => page.getByRole('navigation', { name: 'Pages' });
const dots = (page: Page) => pager(page).getByRole('button', { name: /^Page / });

/** The index of the page the dots call current, once the scroller has come to rest on it. */
async function restingPage(page: Page): Promise<number> {
  let at = -1;
  await expect
    .poll(async () => {
      const state = await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>('.atm-pages')!;
        const current = [...document.querySelectorAll('.atm-pager [aria-label^="Page "]')].findIndex((dot) => dot.getAttribute('aria-current') === 'true');
        return { current, offset: Math.abs(scroller.scrollLeft - current * scroller.clientWidth) };
      });
      at = state.current;
      return state.current >= 0 && state.offset < 1;
    })
    .toBe(true);
  return at;
}

async function goTo(page: Page, k: number) {
  await dots(page).nth(k).click();
  await expect(dots(page).nth(k)).toHaveAttribute('aria-current', 'true');
  expect(await restingPage(page)).toBe(k);
}

/** The boxes of the tiles on page k, and of the attribution link and the page buttons. */
function pageBoxes(page: Page, k: number) {
  return page.evaluate((k) => {
    const box = (el: Element | null) => (el ? (el.getBoundingClientRect().toJSON() as DOMRect) : null);
    const pages = [...document.querySelectorAll('.atm-pages > .atm-page')];
    return {
      tiles: [...(pages[k]?.querySelectorAll('[data-tile]') ?? [])].map((el) => ({ id: (el as HTMLElement).dataset.tile!, box: box(el)! })),
      others: pages.filter((_, i) => i !== k).flatMap((p) => [...p.querySelectorAll('[data-tile]')].map((el) => box(el)!)),
      art: box(document.querySelector('[data-tile="art"]')),
      attribution: box(document.querySelector('a[href="https://open-meteo.com/"]')),
      credits: box([...document.querySelectorAll('button')].find((b) => b.textContent === 'Credits and privacy') ?? null),
      pager: box(document.querySelector('.atm-pager')),
      viewport: { width: innerWidth, height: innerHeight },
    };
  }, k);
}

const inView = (b: Box, v: { width: number; height: number }) => b.left >= -0.5 && b.top >= -0.5 && b.right <= v.width + 0.5 && b.bottom <= v.height + 0.5;
const offScreen = (b: Box, v: { width: number }) => b.right <= 0.5 || b.left >= v.width - 0.5;

async function openPages(page: Page, size: { width: number; height: number }, scheme: 'light' | 'dark') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, size, scheme);
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'pages');
}

/** Every page fits: its tiles, the attribution and the page buttons all on screen, the other pages wholly off it. */
async function expectPagesFit(page: Page, label: string, count: number) {
  await expect(dots(page)).toHaveCount(count);
  const fit = await measure(page);
  expect(fit.scroll.width, label).toBeLessThanOrEqual(fit.scroll.clientWidth);
  expect(fit.scroll.height, label).toBeLessThanOrEqual(fit.scroll.clientHeight);
  expectNoClippingOrOverlap(fit, label);
  for (let k = 0; k < count; k++) {
    await goTo(page, k);
    const where = `${label}, page ${k + 1}`;
    const boxes = await pageBoxes(page, k);
    expect(boxes.tiles.length, where).toBeGreaterThan(0);
    for (const { id, box } of boxes.tiles) expect(inView(box, boxes.viewport), `${where}: ${id} ${JSON.stringify(box)}`).toBe(true);
    for (const box of boxes.others) expect(offScreen(box, boxes.viewport), `${where}: another page shows ${JSON.stringify(box)}`).toBe(true);
    for (const part of ['attribution', 'credits', 'pager'] as const) {
      expect(inView(boxes[part]!, boxes.viewport), `${where}: ${part} ${JSON.stringify(boxes[part])}`).toBe(true);
    }
    expect((await measure(page)).clipped, where).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), where).toBeLessThanOrEqual(0);
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`phone_pages_need_no_vertical_scroll (${scheme})`, async ({ page, context }) => {
    await mockServices(context);
    for (const size of [
      { width: 360, height: 640 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
    ]) {
      await openPages(page, size, scheme);
      // The art is the first page, on its own.
      expect(await page.locator('.atm-page').first().locator('[data-tile]').count()).toBe(1);
      await expect(page.locator('.atm-page').first().locator('[data-tile="art"]')).toHaveCount(1);
      await expectPagesFit(page, `${size.width}x${size.height} ${scheme}`, 4);
    }
  });

  test(`portrait_tablet_needs_no_scroll (${scheme})`, async ({ page, context }) => {
    await mockServices(context);
    for (const size of [
      { width: 820, height: 1180 },
      { width: 768, height: 1024 },
    ]) {
      await openPages(page, size, scheme);
      const label = `${size.width}x${size.height} ${scheme}`;
      await expect(page.locator('.atm-home')).toHaveAttribute('data-art', 'apart');
      await expectPagesFit(page, label, 3);
      // The art stays on top, above whichever page is showing.
      const { art, tiles, viewport } = await pageBoxes(page, 2);
      expect(inView(art!, viewport), label).toBe(true);
      for (const { box } of tiles) expect(box.top, label).toBeGreaterThanOrEqual(art!.bottom);
    }
  });

  test(`pages_before_the_forecast_fit (${scheme})`, async ({ page, context }) => {
    await mockServices(context, { weather: 'error' });
    await page.emulateMedia({ colorScheme: scheme });
    for (const size of [
      { width: 360, height: 640 },
      { width: 820, height: 1180 },
    ]) {
      await page.setViewportSize(size);
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      const label = `${size.width}x${size.height} ${scheme}`;
      await expect(pager(page), label).toHaveCount(0);
      const fit = await measure(page);
      expect(fit.scroll.height, label).toBeLessThanOrEqual(fit.scroll.clientHeight);
      expect(fit.clipped, label).toEqual([]);
      const { art, attribution, viewport } = await pageBoxes(page, 0);
      expect(inView(art!, viewport) && inView(attribution!, viewport), label).toBe(true);
    }
  });
}

test('every_reading_reachable_by_buttons_and_keyboard', async ({ page, context }) => {
  await mockServices(context);
  // Full motion: the buttons scroll smoothly.
  await open(page, { width: 390, height: 844 }, 'light');
  const titles = await page.locator('.atm-card h2').allTextContents();
  expect(titles).toHaveLength(11);
  const live = pager(page).locator('[aria-live="polite"]');
  await expect(live).toHaveText('Page 1 of 4: Now');

  // Next, by keyboard alone, through every page; each reading is on screen on one of them.
  const seen = new Set<string>();
  const next = pager(page).getByRole('button', { name: 'Next page' });
  await next.focus();
  for (let k = 0; k < 4; k++) {
    if (k > 0) await page.keyboard.press('Enter');
    expect(await restingPage(page)).toBe(k);
    await expect(live).toHaveText(new RegExp(`^Page ${k + 1} of 4: `));
    const visible = await page.$$eval('.atm-card h2', (els) =>
      els.filter((el) => {
        const r = el.closest('.atm-card')!.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      }).map((el) => el.textContent ?? ''),
    );
    for (const title of visible) seen.add(title);
  }
  expect([...seen].sort()).toEqual([...titles].sort());
  // Next on the last page stays put, and says it cannot go on.
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  expect(await restingPage(page)).toBe(3);
  // Previous goes back one.
  await pager(page).getByRole('button', { name: 'Previous page' }).click();
  expect(await restingPage(page)).toBe(2);

  // Tab through everything from the top: focus is never left on something off screen.
  await page.reload();
  await expect(page.locator('.atm-card')).toHaveCount(11);
  expect(await restingPage(page)).toBe(0);
  const reached: string[] = [];
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(250);
    const focus = await page.evaluate(() => {
      const el = document.activeElement!;
      const r = el.getBoundingClientRect();
      return { name: `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 20)}`, on: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, body: el === document.body };
    });
    if (focus.body) break;
    reached.push(focus.name);
    expect(focus.on, `focus on ${focus.name} is off screen`).toBe(true);
  }
  // The hourly strip, on page 2, was among them.
  expect(reached.some((name) => /scrolls sideways/i.test(name)), reached.join(', ')).toBe(true);
});

test('rotate_on_last_page_keeps_it_valid', async ({ page, context }) => {
  await mockServices(context);
  for (const [narrow, wide, last] of [
    [{ width: 390, height: 844 }, { width: 1366, height: 650 }, 3],
    [{ width: 820, height: 1180 }, { width: 1180, height: 820 }, 2],
  ] as const) {
    const label = `${narrow.width}x${narrow.height}`;
    await openPages(page, narrow, 'light');
    await goTo(page, last);
    await pager(page).getByRole('button', { name: 'Next page' }).focus();
    await page.setViewportSize(wide);
    await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'grid');
    await page.waitForTimeout(300);
    const grid = await measure(page);
    expect(grid.scroll.height, `${label} to grid`).toBeLessThanOrEqual(grid.scroll.clientHeight);
    expectNoClippingOrOverlap(grid, `${label} to grid`);
    await page.setViewportSize(narrow);
    await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'pages');
    // Back on the same page, with its tiles on screen and the indicator right.
    expect(await restingPage(page), label).toBe(last);
    await expect(dots(page).nth(last)).toHaveAttribute('aria-current', 'true');
    const boxes = await pageBoxes(page, last);
    for (const { id, box } of boxes.tiles) expect(inView(box, boxes.viewport), `${label}: ${id}`).toBe(true);
    expect((await measure(page)).clipped, label).toEqual([]);
    // Focus is on screen, or back at the start of the page.
    const focus = await page.evaluate(() => {
      const r = document.activeElement!.getBoundingClientRect();
      return document.activeElement === document.body || (r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight);
    });
    expect(focus, label).toBe(true);
  }
});

test('phone_page_survives_a_portrait_tablet', async ({ page, context }) => {
  await mockServices(context);
  // On the art page, the screen grows to a portrait tablet (no art page there) and back: still the art page.
  await openPages(page, { width: 390, height: 844 }, 'light');
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.locator('.atm-home')).toHaveAttribute('data-art', 'apart');
  expect(await restingPage(page)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.atm-home')).toHaveAttribute('data-art', 'page');
  expect(await restingPage(page)).toBe(0);
  const { tiles, viewport } = await pageBoxes(page, 0);
  expect(tiles.map((t) => t.id)).toEqual(['art']);
  expect(inView(tiles[0]!.box, viewport)).toBe(true);
});

test('next_pressed_right_after_load_still_moves', async ({ page, context }) => {
  await mockServices(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.atm-card')).toHaveCount(11);
  // Straight away, while the content is still settling: the browser may drop the smooth scroll then. Drop it for sure.
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('.atm-pages')!;
    const original = scroller.scrollTo.bind(scroller);
    scroller.scrollTo = ((options?: ScrollToOptions) => {
      scroller.scrollTo = original;
      if (options?.behavior !== 'smooth') original(options);
    }) as typeof scroller.scrollTo;
  });
  await pager(page).getByRole('button', { name: 'Next page' }).click();
  expect(await restingPage(page)).toBe(1);
  const { tiles, viewport } = await pageBoxes(page, 1);
  for (const { id, box } of tiles) expect(inView(box, viewport), id).toBe(true);
});

test('landscape_phone_scrolls_without_clipping', async ({ page, context }) => {
  await mockServices(context);
  for (const scheme of ['light', 'dark'] as const) {
    for (const [size, text] of [
      [{ width: 844, height: 390 }, null],
      [{ width: 390, height: 844 }, '150%'],
      [{ width: 360, height: 640 }, '150%'],
    ] as const) {
      await openPages(page, size, scheme);
      if (text) {
        await page.addStyleTag({ content: `html { font-size: ${text} !important; }` });
        await page.waitForTimeout(300);
      }
      const label = `${size.width}x${size.height} ${scheme}${text ? `, text at ${text}` : ''}`;
      const fit = await measure(page);
      expect(fit.scroll.width, label).toBeLessThanOrEqual(fit.scroll.clientWidth);
      expectNoClippingOrOverlap(fit, label);
      for (let k = 0; k < 4; k++) {
        await goTo(page, k);
        const boxes = await pageBoxes(page, k);
        // Sideways each page fits; downwards the page may scroll, and the attribution is there at the end.
        for (const { id, box } of boxes.tiles) {
          expect(box.left >= 0 && box.right <= boxes.viewport.width, `${label}, page ${k + 1}: ${id}`).toBe(true);
        }
        expect((await measure(page)).clipped, `${label}, page ${k + 1}`).toEqual([]);
      }
      await page.locator('.atm-footer').scrollIntoViewIfNeeded();
      const { attribution, viewport } = await pageBoxes(page, 3);
      expect(inView(attribution!, viewport), label).toBe(true);
    }
  }
});

test('long_and_missing_values_fit_on_phone_pages', async ({ browser }) => {
  for (const [label, mock, expected] of HARD_CASES) {
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 48.8584, longitude: 2.2945 });
    await context.addInitScript(() => localStorage.setItem('atmos.settings', JSON.stringify({ units: 'imperial', motion: 'auto' })));
    await mockServices(context, mock);
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('.atm-card')).toHaveCount(11);
    await expect(page.locator('main')).toContainText(expected);
    const fit = await measure(page);
    expect(fit.scroll.width, label).toBeLessThanOrEqual(fit.scroll.clientWidth);
    expect(fit.scroll.height, label).toBeLessThanOrEqual(fit.scroll.clientHeight);
    expectNoClippingOrOverlap(fit, label);
    for (let k = 0; k < 4; k++) {
      await goTo(page, k);
      expect((await measure(page)).clipped, `${label}, page ${k + 1}`).toEqual([]);
    }
    await context.close();
  }
});

/** Paris times across the mocked day (sunrise 07:00, sunset 20:00): every position of the sun on its arc. */
const SUN_TIMES = ['07:00', '09:00', '12:00', '15:00', '19:00', '20:30'];

test('every_tile_fits_at_every_time_of_day', async ({ browser }) => {
  test.setTimeout(180_000);
  expect(new Date(TEST_NOW).toISOString().slice(0, 10)).toBe('2026-12-02');
  for (const time of SUN_TIMES) {
    // Paris is UTC+1 on the test date.
    const [h, m] = time.split(':').map(Number);
    const now = Date.parse('2026-12-02T00:00:00Z') + ((h! - 1) * 60 + m!) * 60_000;
    // Reduced motion: every picture is drawn at its final place at once, so there is nothing to wait for.
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    await mockServices(context, { now });
    const page = await context.newPage();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const size of [
        { width: 1024, height: 620 },
        { width: 1366, height: 650 },
        { width: 1920, height: 960 },
      ]) {
        const label = `${time} Paris, ${size.width}x${size.height} ${scheme}`;
        await page.setViewportSize(size);
        await page.goto('/');
        await expect(page.locator('.atm-card')).toHaveCount(11);
        await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'grid');
        const fit = await measure(page);
        expect(fit.scroll.height, label).toBeLessThanOrEqual(fit.scroll.clientHeight);
        expectNoClippingOrOverlap(fit, label);
      }
      // The phone's page with the sun on it.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'pages');
      await expect(page.locator('.atm-card')).toHaveCount(11);
      const k = await page.evaluate(() =>
        [...document.querySelectorAll('.atm-pages > .atm-page')].findIndex((p) => p.querySelector('[data-tile="sun"]')),
      );
      await goTo(page, k);
      expect((await measure(page)).clipped, `${time} Paris, phone page ${k + 1} ${scheme}`).toEqual([]);
    }
    await context.close();
  }
});
