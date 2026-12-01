import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { Credits } from '../../components/Credits';
import { layoutFor } from '../../lib/layout';
import { Dashboard, TILE_IDS, type TileId } from '../Dashboard';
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
  expect(container.firstElementChild!.getAttribute('data-layout')).toBe('fold');
  // Each column is exactly one segment wide, and the gap between them is the hinge.
  const split = css.match(/@media \(horizontal-viewport-segments: 2\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(split).toMatch(/grid-template-columns:\s*env\(viewport-segment-width 0 0\)\s+env\(viewport-segment-width 1 0\)/);
  expect(split).toMatch(/column-gap:\s*calc\(env\(viewport-segment-left 1 0\) - env\(viewport-segment-right 0 0\)\)/);
  // The art alone fills the first segment; every other tile and the footer sit in the second.
  const rows = [...split.matchAll(/"([^"]+)"/g)].map((row) => row[1]!.trim().split(/\s+/));
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toHaveLength(2);
  expect(rows.every(([first]) => first === 'art')).toBe(true);
  expect(rows.map(([, second]) => second)).toEqual([...TILE_IDS.filter((id) => id !== 'art'), 'footer']);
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
