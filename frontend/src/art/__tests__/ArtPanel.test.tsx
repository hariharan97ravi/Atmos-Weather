import { cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Condition } from '../../lib/api';
import type { Tier } from '../../lib/tier';
import type { Mood } from '../../characters/moods';
import { ArtPanel } from '../ArtPanel';
import css from '../art.css?raw';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom cannot draw; which spec reaches the canvas is what matters.
vi.mock('../../scenes/layers/ParticleLayer', () => ({
  ParticleLayer: ({ spec, amount }: { spec: { kind: string }; amount: number }) => (
    <canvas data-testid="particles" data-kind={spec.kind} data-amount={amount} />
  ),
}));

const reduced = vi.hoisted(() => ({ on: false }));
vi.mock('../../lib/motion', async (original) => ({
  ...(await original<typeof import('../../lib/motion')>()),
  useMediaQuery: (query: string) => query.includes('reduce') && reduced.on,
}));

afterEach(() => {
  cleanup();
  reduced.on = false;
});

const panel = (mood: Mood | null, condition: Condition, tier: Tier, isDay = true) =>
  render(
    <ArtPanel
      mood={mood}
      condition={condition}
      isDay={isDay}
      tier={tier}
      header={<h1>Paris</h1>}
      toolbar={<button type="button">Search places</button>}
    />,
  );

test('art_panel_low_tier_has_no_front_effects', () => {
  for (const [mood, condition] of [
    ['rain_splash', 'rain'],
    ['sunny_play', 'clear'],
    ['idle', 'snow'],
  ] as const) {
    const { container, unmount } = panel(mood, condition, 'low');
    expect(container.querySelector('canvas, .atm-petal'), mood).toBeNull();
    // The drawing still shows, at rest.
    expect(container.querySelector(`[data-placeholder="${mood}"]`), mood).not.toBeNull();
    unmount();
  }
});

test('art_panel_reduced_motion_has_no_front_effects', () => {
  reduced.on = true;
  const { container } = panel('rain_splash', 'rain', 'high');
  expect(container.querySelector('canvas, .atm-petal')).toBeNull();
});

test('art_panel_front_effects_follow_the_weather', () => {
  const rain = panel('rain_splash', 'rain', 'high');
  expect(rain.getByTestId('particles').dataset.kind).toBe('rain');
  expect(Number(rain.getByTestId('particles').dataset.amount)).toBeGreaterThan(0);
  rain.unmount();

  const snow = panel('idle', 'snow', 'medium');
  expect(snow.getByTestId('particles').dataset.kind).toBe('snow');
  snow.unmount();

  // Sun: petals in front, and no sky-only effects (rays, stars) over the subjects.
  const sunny = panel('sunny_play', 'clear', 'high');
  expect(sunny.container.querySelectorAll('.atm-petal').length).toBeGreaterThan(0);
  expect(sunny.queryByTestId('particles')).toBeNull();
  sunny.unmount();

  const night = panel('night_sleep', 'clear', 'high', false);
  expect(night.queryByTestId('particles')).toBeNull();
  expect(night.container.querySelector('.atm-petal')).toBeNull();
});

test('art_panel_layers_are_decorative_and_text_sits_on_top', () => {
  const ref = createRef<HTMLDivElement>();
  const { container, getByRole } = render(
    <ArtPanel ref={ref} mood="sunny_play" condition="clear" isDay tier="high" header={<h1>Paris</h1>} toolbar={<span>tools</span>} />,
  );
  const root = container.firstElementChild as HTMLElement;
  expect(ref.current).toBe(root);
  expect(root.dataset.mood).toBe('sunny_play');
  // Back to front: backdrop and art, effects (both in the decorative frame), then the text with its backing.
  expect([...root.children].map((el) => el.className)).toEqual(['atm-art-frame', 'atm-art-top']);
  const frame = root.firstElementChild!;
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  expect([...frame.children].map((el) => el.className)).toEqual(['atm-art-back', 'atm-art-front']);
  expect(getByRole('heading', { level: 1 }).closest('.atm-art-top')).not.toBeNull();
});

test('art_panel_text_takes_the_dark_backing_over_dark_moods', () => {
  for (const [mood, surface] of [
    ['night_sleep', 'dark'],
    ['window_sad', 'dark'],
    ['sunny_play', undefined],
    ['rain_splash', undefined],
    ['idle', undefined],
  ] as const) {
    const { container, unmount } = panel(mood, 'cloudy', 'low');
    expect((container.firstElementChild as HTMLElement).dataset.surface, mood).toBe(surface);
    unmount();
  }
});

test('art_panel_without_a_mood_shows_the_backdrop_only', () => {
  const { container } = panel(null, 'clear', 'high');
  expect((container.firstElementChild as HTMLElement).dataset.mood).toBe('idle');
  expect(container.querySelector('[data-placeholder]')).toBeNull();
});

test('art_depth_scales_past_the_furthest_travel', () => {
  // Art: scaled 1.06 (3% spare each side) and moved at most 2%; effects bled 6% and moved at most 5%.
  expect(css).toMatch(/\.atm-art-back \{[^}]*translate\(calc\(var\(--scene-x, 0\) \* -2%\), calc\(var\(--scene-y, 0\) \* -2%\)\) scale\(1\.06\)/);
  expect(css).toMatch(/\.atm-art-front \{[^}]*inset: -6%[^}]*translate\(calc\(var\(--scene-x, 0\) \* -5%\), calc\(var\(--scene-y, 0\) \* -5%\)\)/);
});
