import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Credits } from '../../components/Credits';
import { layoutFor } from '../../lib/layout';
import css from '../home.css?raw';
import { HomeLayout } from '../Home';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('test_layout_breakpoints', () => {
  expect(layoutFor(320, 1)).toBe('phone');
  expect(layoutFor(599, 1)).toBe('phone');
  expect(layoutFor(600, 1)).toBe('tablet');
  expect(layoutFor(1023, 1)).toBe('tablet');
  expect(layoutFor(1024, 1)).toBe('desktop');
  expect(layoutFor(2560, 1)).toBe('desktop');
  // Two segments side by side is a foldable or dual-screen device, whatever its width.
  expect(layoutFor(1114, 2)).toBe('foldable-split');
  expect(layoutFor(540, 2)).toBe('foldable-split');
  // Bad input still gives a usable layout.
  expect(layoutFor(NaN, 0)).toBe('phone');
});

test('test_foldable_split_keeps_cards_off_the_fold', () => {
  const { container } = render(
    <HomeLayout layout="foldable-split" side={<p>Hero</p>}>
      <section className="atm-card">A card</section>
    </HomeLayout>,
  );
  const root = container.firstElementChild!;
  expect(root.getAttribute('data-layout')).toBe('foldable-split');
  // Exactly two panes: the summary on one screen, every card on the other.
  const panes = root.querySelectorAll(':scope > .atm-pane');
  expect(panes).toHaveLength(2);
  expect(within(panes[0] as HTMLElement).queryByText('A card')).toBeNull();
  expect(within(panes[1] as HTMLElement).getByText('A card')).toBeTruthy();

  // Each pane is exactly one segment wide, and the gap between them is the hinge.
  const split = css.match(/@media \(horizontal-viewport-segments: 2\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
  expect(split).toMatch(/grid-template-columns:\s*env\(viewport-segment-width 0 0\)\s+env\(viewport-segment-width 1 0\)/);
  expect(split).toMatch(/column-gap:\s*calc\(env\(viewport-segment-left 1 0\) - env\(viewport-segment-right 0 0\)\)/);
  // Nothing in the split may span both columns.
  expect(split).not.toMatch(/grid-column:\s*1\s*\/\s*-1/);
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
