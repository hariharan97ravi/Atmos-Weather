/** The grid layout fits the screen with no page scroll, and never clips or overlaps tile content to get there. */
import { expect, test, type Page } from '@playwright/test';
import { mockServices } from './mock';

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
        const sideways = strip || !!el.parentElement?.closest('.atm-hours');
        const style = getComputedStyle(el);
        if (scrolls(el) && !strip) fail(`scroll container: ${name(el)}`);
        if (text && !inside(el.getBoundingClientRect(), sideways)) fail(`outside its tile: ${name(el)}`);
        if (text && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1) {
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
  ['a squashed hourly strip', '.atm-hours { height: 30px; }'],
  ['text cut off with an ellipsis', "[data-tile='air'] .atm-note { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; width: 40px; }"],
  ['tiny text', "[data-tile='uv'] .atm-note { font-size: 10px; }"],
  ['text pushed out of its tile', "[data-tile='wind'] .atm-value { margin-left: 400px; }"],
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
test('footer_follows_the_art_before_data', async ({ page, context }) => {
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

  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1114,
      height: 705,
      deviceScaleFactor: 1,
      mobile: false,
      displayFeature: { orientation: 'vertical', offset: 540, maskLength: 34 },
    });
  } catch {
    test.skip(true, 'This browser cannot emulate a fold');
  }
  const fold = await place();
  await expect(page.locator('.atm-home')).toHaveAttribute('data-layout', 'fold');
  // Alone in the second segment, the footer starts at the top.
  expect(fold.footer.top, 'fold').toBeLessThanOrEqual(fold.art.top + 1);
});
