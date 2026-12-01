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
}

/** Measures the page. Text inside a scroll container (the hourly strip) is reachable by scrolling, so only the container is checked. */
function measure(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const plain = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY + getComputedStyle(el).overflowX);
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
    const clipped: string[] = [];
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-tile]')].map((tile) => {
      const box = tile.getBoundingClientRect();
      const inside = (r: DOMRect) =>
        r.width === 0 || (r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
      // Screen-reader text is clipped to 1px on purpose.
      for (const el of [tile, ...tile.querySelectorAll('*')].filter((e) => !e.closest('.sr-only'))) {
        let scroller = el.parentElement;
        while (scroller && scroller !== tile && !scrolls(scroller)) scroller = scroller.parentElement;
        const inScroller = !!scroller && scroller !== tile;
        if (!inScroller && !inside(el.getBoundingClientRect()) && (el.textContent ?? '').trim()) {
          clipped.push(`${tile.dataset.tile}: outside its tile: ${name(el)}`);
        }
        if (!inScroller && !scrolls(el) && (el.textContent ?? '').trim() && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0) {
          clipped.push(`${tile.dataset.tile}: overflows (${el.scrollHeight} > ${el.clientHeight}): ${name(el)}`);
        }
        if (inScroller) continue;
        for (const node of el.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          if (!inside(range.getBoundingClientRect())) clipped.push(`${tile.dataset.tile}: text outside: "${node.textContent.trim()}"`);
        }
      }
      return { id: tile.dataset.tile ?? '', box: plain(box) };
    });
    const link = document.querySelector('a[href="https://open-meteo.com/"]');
    const root = document.documentElement;
    return {
      scroll: { width: root.scrollWidth, clientWidth: root.clientWidth, height: root.scrollHeight, clientHeight: root.clientHeight },
      viewport: { width: innerWidth, height: innerHeight },
      tiles,
      clipped,
      attribution: link ? plain(link.getBoundingClientRect()) : null,
    };
  });
}

const overlaps = (a: Box, b: Box) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

function expectNoClippingOrOverlap(fit: Fit, label: string) {
  expect(fit.tiles.length, label).toBe(10);
  expect(fit.clipped, label).toEqual([]);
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

test('enlarged_text_scrolls_instead_of_clipping', async ({ page, context }) => {
  await mockServices(context);
  for (const scheme of ['light', 'dark'] as const) {
    await open(page, { width: 1366, height: 650 }, scheme);
    await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
    await page.waitForTimeout(300);
    const fit = await measure(page);
    expectNoClippingOrOverlap(fit, `1366x650 ${scheme}, text at 150%`);
  }
});
