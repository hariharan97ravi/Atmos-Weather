import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { Credits } from '../../components/Credits';
import { layoutFor } from '../../lib/layout';
import { Dashboard, PHONE_PAGES, TILE_IDS, type TileId } from '../Dashboard';
import css from '../dashboard.css?raw';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('test_layout_breakpoints', () => {
  expect(layoutFor(320, 640, 1)).toBe('pages');
  expect(layoutFor(1023, 800, 1)).toBe('pages');
  expect(layoutFor(1024, 620, 1)).toBe('grid');
  expect(layoutFor(2560, 1440, 1)).toBe('grid');
  // A short grid viewport is still the grid; the page simply scrolls.
  expect(layoutFor(1024, 500, 1)).toBe('grid');
  // Two segments side by side is a foldable or dual-screen device, whatever its width.
  expect(layoutFor(800, 700, 2)).toBe('fold');
  expect(layoutFor(1114, 705, 2)).toBe('fold');
  // Bad input still gives a usable layout.
  expect(layoutFor(NaN, 700, 1)).toBe('pages');
});

const tiles = Object.fromEntries(TILE_IDS.map((id) => [id, <section className="atm-card">{`Tile ${id}`}</section>])) as Record<
  TileId,
  ReactNode
>;

test('test_dashboard_wraps_every_tile_in_its_grid_area', () => {
  const { container } = render(<Dashboard layout="grid" tiles={tiles} footer={<p>Footer</p>} />);
  const root = container.firstElementChild!;
  expect(root.getAttribute('data-layout')).toBe('grid');
  for (const id of TILE_IDS) {
    const tile = root.querySelector<HTMLElement>(`:scope > [data-tile="${id}"]`)!;
    expect(within(tile).getByText(`Tile ${id}`)).toBeTruthy();
    expect(tile.style.gridArea).toBe(id);
  }
  expect(screen.getByText('Footer').closest('[data-tile]')).toBeNull();
  // The grid areas named in the CSS match the tiles, and the art runs the full height.
  const grid = css.match(/\.atm-home\[data-layout='grid'\] \{([\s\S]*?)\n\}/)?.[1] ?? '';
  const rows = [...grid.matchAll(/"([^"]+)"/g)].map((row) => row[1]!.trim().split(/\s+/));
  expect(rows).toHaveLength(5);
  expect(rows.every((row) => row[0] === 'art')).toBe(true);
  expect(new Set(rows.flat())).toEqual(new Set([...TILE_IDS, 'footer']));
});

test('test_empty_tiles_are_left_out', () => {
  const { container } = render(
    <Dashboard layout="grid" tiles={{ ...tiles, hourly: null, daily: undefined }} footer={<p>Footer</p>} />,
  );
  expect(container.querySelector('[data-tile="hourly"]')).toBeNull();
  expect(container.querySelector('[data-tile="daily"]')).toBeNull();
  expect(container.querySelector('[data-tile="uv"]')).not.toBeNull();
});

test('test_fold_keeps_tiles_off_the_fold', () => {
  const { container } = render(<Dashboard layout="fold" tiles={tiles} footer={<p>Footer</p>} />);
  const root = container.firstElementChild!;
  expect(root.getAttribute('data-layout')).toBe('fold');
  // Each column is exactly one segment wide, and the gap between them is the hinge.
  const split = css.match(/@media \(horizontal-viewport-segments: 2\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(split).toMatch(/grid-template-columns:\s*env\(viewport-segment-width 0 0\)\s+env\(viewport-segment-width 1 0\)/);
  expect(split).toMatch(/column-gap:\s*calc\(env\(viewport-segment-left 1 0\) - env\(viewport-segment-right 0 0\)\)/);
  // The art alone fills the first segment; the swipe pages, their buttons and the footer sit in the second.
  const rows = [...split.matchAll(/"([^"]+)"/g)].map((row) => row[1]!.trim().split(/\s+/));
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toHaveLength(2);
  expect(rows.every(([first]) => first === 'art')).toBe(true);
  // Twice: the fold rule, and its before-the-forecast rule, which restates the areas.
  expect(rows.map(([, second]) => second)).toEqual(['pages', 'pager', 'footer', 'pages', 'pager', 'footer']);
  // The art is outside the pages; the three tile pages swipe beside it.
  expect(root.querySelector(':scope > [data-tile="art"]')).not.toBeNull();
  expect(pageTiles(root)).toEqual(PHONE_PAGES.slice(1));
});

test('test_phone_pages_hold_every_tile_once', () => {
  expect(PHONE_PAGES).toEqual([['art'], ['hourly', 'wind', 'uv', 'humidity'], ['daily'], ['air', 'sun', 'rainFeels', 'visPressure']]);
  expect([...PHONE_PAGES.flat()].sort()).toEqual([...TILE_IDS].sort());
});

/** The tile ids on each swipe page, in order. */
const pageTiles = (root: Element) =>
  [...root.querySelectorAll('.atm-pages > .atm-page')].map((page) =>
    [...page.querySelectorAll(':scope > [data-tile]')].map((tile) => tile.getAttribute('data-tile')),
  );

/** Phone or portrait tablet, by the media query that puts the art above the pages. */
function stubScreen(tallTablet: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: tallTablet && query === '(min-width: 600px) and (orientation: portrait)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

/** The scroller as the browser would size it: each page one width wide. */
function sized(root: Element, width = 360) {
  const scroller = root.querySelector<HTMLElement>('.atm-pages')!;
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: width });
  const scrollTo = vi.fn((options: ScrollToOptions) => (scroller.scrollLeft = options.left ?? 0));
  scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
  return { scroller, scrollTo };
}

const current = () => screen.getAllByRole('button', { name: /^Page / }).findIndex((dot) => dot.getAttribute('aria-current') === 'true');

test('test_phone_swipes_through_four_pages', async () => {
  stubScreen(false);
  const { container } = render(
    <Dashboard layout="pages" tiles={{ ...tiles, daily: <section className="atm-card"><button type="button">Day</button></section> }} footer={<p>Footer</p>} />,
  );
  const root = container.firstElementChild!;
  expect(root.getAttribute('data-layout')).toBe('pages');
  // The art is the first page; nothing sits outside the pages but their buttons and the footer.
  expect(pageTiles(root)).toEqual(PHONE_PAGES);
  expect(root.querySelector(':scope > [data-tile]')).toBeNull();
  // One attribution footer for every page, outside the swiping part, so it is always on screen.
  expect(screen.getAllByText('Footer')).toHaveLength(1);
  expect(screen.getByText('Footer').closest('.atm-pages')).toBeNull();

  const nav = screen.getByRole('navigation', { name: 'Pages' });
  const dots = within(nav).getAllByRole('button', { name: /^Page / });
  expect(dots.map((dot) => dot.getAttribute('aria-label'))).toEqual([
    'Page 1 of 4: Now',
    'Page 2 of 4: Hourly, wind, UV and humidity',
    'Page 3 of 4: 10 days',
    'Page 4 of 4: Air, sun, rain, feels like, visibility and pressure',
  ]);
  expect(current()).toBe(0);
  const previous = within(nav).getByRole('button', { name: 'Previous page' });
  const next = within(nav).getByRole('button', { name: 'Next page' });
  expect(previous.getAttribute('aria-disabled')).toBe('true');
  const live = nav.querySelector('[aria-live="polite"]')!;
  expect(live.textContent).toBe('Page 1 of 4: Now');

  const { scroller, scrollTo } = sized(root);
  fireEvent.click(next);
  expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 360 }));
  expect(current()).toBe(1);
  expect(live.textContent).toBe('Page 2 of 4: Hourly, wind, UV and humidity');
  expect(previous.getAttribute('aria-disabled')).toBe('false');

  fireEvent.click(dots[3]!);
  expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 1080 }));
  expect(next.getAttribute('aria-disabled')).toBe('true');
  // Next on the last page goes nowhere.
  fireEvent.click(next);
  expect(scrollTo).toHaveBeenCalledTimes(2);

  // A swipe: the indicator follows once the scrolling stops.
  scroller.scrollLeft = 720;
  fireEvent.scroll(scroller);
  await waitFor(() => expect(current()).toBe(2));
  expect(live.textContent).toBe('Page 3 of 4: 10 days');

  // Focus on another page brings that page into view at once.
  fireEvent.click(dots[0]!);
  act(() => screen.getByRole('button', { name: 'Day' }).focus());
  expect(scroller.scrollLeft).toBe(720);
  expect(current()).toBe(2);
});

test('test_portrait_tablet_keeps_the_art_above_three_pages', () => {
  stubScreen(true);
  const { container } = render(<Dashboard layout="pages" tiles={tiles} footer={<p>Footer</p>} />);
  const root = container.firstElementChild!;
  expect(root.getAttribute('data-art')).toBe('apart');
  expect(root.querySelector(':scope > [data-tile="art"]')).not.toBeNull();
  expect(pageTiles(root)).toEqual(PHONE_PAGES.slice(1));
  expect(screen.getAllByRole('button', { name: /^Page / })).toHaveLength(3);
});

test('test_pages_before_the_forecast_are_just_the_art', () => {
  stubScreen(false);
  const empty = Object.fromEntries(TILE_IDS.map((id) => [id, id === 'art' ? tiles.art : null])) as Record<TileId, ReactNode>;
  const { container } = render(<Dashboard layout="pages" tiles={empty} footer={<p>Footer</p>} />);
  // No empty pages to swipe to, so no page buttons.
  expect(pageTiles(container.firstElementChild!)).toEqual([['art']]);
  expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
  expect(screen.getByText('Footer')).toBeTruthy();
});

test('test_layout_change_keeps_a_shown_page', () => {
  stubScreen(false);
  const footer = <p>Footer</p>;
  const { container, rerender } = render(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  sized(container.firstElementChild!);
  fireEvent.click(screen.getByRole('button', { name: /^Page 4 / }));
  // To the grid and back: still the last page.
  rerender(<Dashboard layout="grid" tiles={tiles} footer={footer} />);
  expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
  rerender(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  expect(current()).toBe(3);
  // Fewer pages (the forecast is reloading): the dots show the nearest page that exists...
  const fewer = { ...tiles, air: null, sun: null, rainFeels: null, visPressure: null };
  rerender(<Dashboard layout="pages" tiles={fewer} footer={footer} />);
  expect(screen.getAllByRole('button', { name: /^Page / })).toHaveLength(3);
  expect(current()).toBe(2);
  // ...and the chosen page comes back with them.
  rerender(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  expect(current()).toBe(3);
});

test('test_phone_page_survives_a_tablet_or_fold', () => {
  const footer = <p>Footer</p>;
  stubScreen(false);
  const { container, rerender } = render(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  // On the art page, to a portrait tablet (where the art is not a page) and back: still the art page.
  stubScreen(true);
  rerender(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  expect(current()).toBe(0);
  stubScreen(false);
  rerender(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  expect(current()).toBe(0);
  expect(screen.getAllByRole('button', { name: /^Page / })).toHaveLength(4);
  // On the 10-day page, to the fold and back: still the 10-day page.
  sized(container.firstElementChild!);
  fireEvent.click(screen.getByRole('button', { name: /^Page 3 / }));
  rerender(<Dashboard layout="fold" tiles={tiles} footer={footer} />);
  expect(current()).toBe(1);
  rerender(<Dashboard layout="pages" tiles={tiles} footer={footer} />);
  expect(current()).toBe(2);
});

test('test_a_dropped_smooth_scroll_is_finished', async () => {
  stubScreen(false);
  const { container } = render(<Dashboard layout="pages" tiles={tiles} footer={<p>Footer</p>} />);
  const { scroller } = sized(container.firstElementChild!);
  // The browser drops the smooth scroll: nothing moves and no scroll event comes.
  const scrollTo = vi.fn((options: ScrollToOptions) => {
    if (options.behavior !== 'smooth') scroller.scrollLeft = options.left ?? 0;
  });
  scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  // The fallback goes to the page asked for, at once.
  await waitFor(() => expect(scroller.scrollLeft).toBe(360), { timeout: 2000 });
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 360, behavior: 'auto' });
  expect(current()).toBe(1);
});

test('test_credits_include_open_meteo_attribution', () => {
  render(<Credits />);
  const meteo = screen.getByRole('link', { name: 'Weather data by Open-Meteo.com' });
  expect(meteo.getAttribute('href')).toBe('https://open-meteo.com/');
  const licence = screen.getByRole('link', { name: /CC BY 4\.0/ });
  expect(licence.getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/');
  expect(screen.getByText(/Copernicus Atmosphere Monitoring Service/)).toBeTruthy();
  // No animation files yet, so the drawings are credited as original.
  expect(screen.getByText(/original/i)).toBeTruthy();
  expect(screen.getByText(/about 11 km/)).toBeTruthy();
  expect(screen.getByText(/BigDataCloud/)).toBeTruthy();
  for (const link of screen.getAllByRole('link')) {
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('href')).toMatch(/^https:\/\//);
  }
});
