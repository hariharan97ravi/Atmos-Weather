import { act, cleanup, render } from '@testing-library/react';
import { type ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Tier } from '../../lib/tier';
import { Companion } from '../Companion';
import css from '../companion.css?raw';
import { manifest } from '../manifest';
import type { Mood } from '../moods';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const player = vi.hoisted(() => {
  const state = { imports: 0, items: [] as ReturnType<typeof item>[], throws: false };
  function item(params: Record<string, unknown>) {
    const listeners: Record<string, () => void> = {};
    return {
      params,
      emit: (name: string) => listeners[name]?.(),
      addEventListener: (name: string, listener: () => void) => void (listeners[name] = listener),
      getDuration: () => 90,
      play: vi.fn(),
      pause: vi.fn(),
      goToAndStop: vi.fn(),
      destroy: vi.fn(),
    };
  }
  const loadAnimation = (params: Record<string, unknown>) => {
    if (state.throws) throw new Error('bad data');
    const made = item(params);
    state.items.push(made);
    return made;
  };
  return { state, loadAnimation };
});
vi.mock('lottie-web/build/player/lottie_light', () => {
  player.state.imports++;
  return { default: { loadAnimation: player.loadAnimation } };
});

const MOODS: Mood[] = ['sunny_play', 'rain_splash', 'window_sad', 'night_sleep', 'idle'];
const lottieJson = { v: '5.7.0', fr: 30, ip: 0, op: 90, w: 200, h: 160, layers: [{ ty: 4 }] };
const fakeLoader = () => vi.fn(async (): Promise<{ default: unknown }> => ({ default: lottieJson }));

let reduced: boolean;
let intersect: (visible: boolean) => void;
const mediaListeners = new Set<() => void>();
beforeEach(() => {
  reduced = false;
  player.state.items.length = 0;
  player.state.throws = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-reduced-motion: reduce)' && reduced;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => act(() => callback([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  setHidden(false);
  mediaListeners.clear();
  for (const mood of MOODS) delete manifest[mood];
  vi.unstubAllGlobals();
});

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
// Lets the dynamic imports settle.
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
async function mount(ui: ReactElement) {
  const view = render(ui);
  await settle();
  return view;
}
const only = () => {
  expect(player.state.items).toHaveLength(1);
  return player.state.items[0]!;
};
const root = (container: HTMLElement) => container.querySelector<HTMLElement>('.atm-companion');
const placeholder = (container: HTMLElement) => container.querySelector('[data-placeholder]');
const stage = (container: HTMLElement) => container.querySelector('[data-lottie]');

// Runs first: the player module stays cached once any test has imported it.
test('test_missing_asset_renders_placeholder', async () => {
  const pictures = new Set<string>();
  for (const mood of MOODS) {
    const { container, unmount } = await mount(<Companion mood={mood} tier="high" />);
    expect(placeholder(container)?.getAttribute('data-placeholder')).toBe(mood);
    expect(stage(container)).toBeNull();
    pictures.add(placeholder(container)!.innerHTML);
    unmount();
  }
  expect(pictures.size).toBe(MOODS.length);
  // Nothing extra is downloaded while no mood has a file.
  expect(player.state.imports).toBe(0);
});

test('test_low_tier_renders_nothing', async () => {
  const load = fakeLoader();
  manifest.idle = load;
  const { container } = await mount(<Companion mood="idle" tier="low" />);
  expect(container.innerHTML).toBe('');
  expect(load).not.toHaveBeenCalled();
  expect(player.state.items).toHaveLength(0);
});

test('test_companion_is_decorative_and_takes_no_taps', async () => {
  const { container } = await mount(<Companion mood="idle" tier="high" />);
  expect(root(container)?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('a, button, input, [tabindex]')).toBeNull();
  expect(css).toMatch(/\.atm-companion\s*\{[^}]*pointer-events:\s*none/);
});

test('test_placeholder_motion_follows_tier_and_reduced_motion', async () => {
  for (const [tier, motion] of [['high', 'high'], ['medium', 'medium']] as [Tier, string][]) {
    const { container, unmount } = await mount(<Companion mood="idle" tier={tier} />);
    expect(root(container)?.dataset.motion).toBe(motion);
    unmount();
  }
  reduced = true;
  const { container } = await mount(<Companion mood="idle" tier="high" />);
  expect(root(container)?.dataset.motion).toBe('none');
  // Every animation is switched on only for a motion level, and rests when not running.
  const animating = css.split('}').filter((rule) => /\banimation(-name)?:/.test(rule));
  expect(animating.length).toBeGreaterThan(0);
  for (const rule of animating) expect(rule).toMatch(/data-motion='(high|medium)'/);
  expect(css).toMatch(/data-motion='medium'[^{]*\{[^}]*animation-iteration-count:\s*\d/);
  expect(css).toMatch(/data-running='false'[^{]*\{[^}]*animation-play-state:\s*paused/);
});

test('test_placeholder_rests_off_screen_and_when_hidden', async () => {
  const { container } = await mount(<Companion mood="idle" tier="high" />);
  const running = () => root(container)?.dataset.running;
  expect(running()).toBe('true');
  intersect(false);
  expect(running()).toBe('false');
  intersect(true);
  setHidden(true);
  expect(running()).toBe('false');
  setHidden(false);
  expect(running()).toBe('true');
});

test('test_asset_replaces_placeholder_once_drawn', async () => {
  manifest.idle = fakeLoader();
  const { container, unmount } = await mount(<Companion mood="idle" tier="high" />);
  const anim = only();
  expect(anim.params).toMatchObject({ renderer: 'svg', loop: true, autoplay: false });
  // The player changes the data it is given, so it must get a copy.
  expect(anim.params.animationData).toEqual(lottieJson);
  expect(anim.params.animationData).not.toBe(lottieJson);
  expect(placeholder(container)).not.toBeNull();
  act(() => anim.emit('DOMLoaded'));
  expect(placeholder(container)).toBeNull();
  expect(anim.play).toHaveBeenCalled();
  unmount();
  expect(anim.destroy).toHaveBeenCalledTimes(1);
});

test('test_medium_tier_asset_loops_a_few_times', async () => {
  manifest.idle = fakeLoader();
  await mount(<Companion mood="idle" tier="medium" />);
  expect(only().params.loop).toBe(2);
});

test('test_asset_pauses_off_screen_and_when_hidden', async () => {
  manifest.idle = fakeLoader();
  await mount(<Companion mood="idle" tier="high" />);
  const anim = only();
  act(() => anim.emit('DOMLoaded'));
  anim.play.mockClear();
  anim.pause.mockClear();
  intersect(false);
  expect(anim.pause).toHaveBeenCalledTimes(1);
  intersect(true);
  expect(anim.play).toHaveBeenCalledTimes(1);
  setHidden(true);
  expect(anim.pause).toHaveBeenCalledTimes(2);
});

test('test_asset_is_a_still_frame_under_reduced_motion', async () => {
  reduced = true;
  manifest.idle = fakeLoader();
  await mount(<Companion mood="idle" tier="high" />);
  const anim = only();
  act(() => anim.emit('DOMLoaded'));
  intersect(false);
  intersect(true);
  expect(anim.params).toMatchObject({ loop: false, autoplay: false });
  expect(anim.goToAndStop).toHaveBeenCalledWith(45, true);
  expect(anim.play).not.toHaveBeenCalled();
});

test('test_mood_change_destroys_the_old_animation', async () => {
  manifest.idle = fakeLoader();
  const view = await mount(<Companion mood="idle" tier="high" />);
  const anim = only();
  act(() => anim.emit('DOMLoaded'));
  view.rerender(<Companion mood="sunny_play" tier="high" />);
  await settle();
  expect(anim.destroy).toHaveBeenCalledTimes(1);
  expect(placeholder(view.container)?.getAttribute('data-placeholder')).toBe('sunny_play');
  expect(stage(view.container)).toBeNull();
});

test('test_late_load_is_ignored', async () => {
  let finish: (value: { default: unknown }) => void = () => {};
  manifest.idle = () => new Promise((resolve) => (finish = resolve));
  const view = await mount(<Companion mood="idle" tier="high" />);
  view.rerender(<Companion mood="sunny_play" tier="high" />);
  finish({ default: lottieJson });
  await settle();
  expect(player.state.items).toHaveLength(0);
  expect(placeholder(view.container)?.getAttribute('data-placeholder')).toBe('sunny_play');
});

test('test_load_or_parse_failure_keeps_placeholder', async () => {
  const broken: (() => Promise<{ default: unknown }>)[] = [
    () => Promise.reject(new Error('offline')),
    () => {
      throw new Error('sync');
    },
    async () => ({ default: null }),
    async () => ({ default: 'not json' }),
    async () => ({ default: { ...lottieJson, layers: [] } }),
    async () => ({ default: { ...lottieJson, op: 'x' } }),
  ];
  for (const load of broken) {
    manifest.idle = load;
    const { container, unmount } = await mount(<Companion mood="idle" tier="high" />);
    expect(placeholder(container)).not.toBeNull();
    expect(player.state.items).toHaveLength(0);
    unmount();
  }
  player.state.throws = true;
  manifest.idle = fakeLoader();
  const { container } = await mount(<Companion mood="idle" tier="high" />);
  expect(placeholder(container)).not.toBeNull();
});

test('test_player_error_events_return_to_placeholder', async () => {
  for (const event of ['data_failed', 'error']) {
    player.state.items.length = 0;
    manifest.idle = fakeLoader();
    const { container, unmount } = await mount(<Companion mood="idle" tier="high" />);
    const anim = only();
    act(() => anim.emit('DOMLoaded'));
    await act(async () => anim.emit(event));
    expect(placeholder(container), event).not.toBeNull();
    expect(anim.destroy).toHaveBeenCalledTimes(1);
    unmount();
    expect(anim.destroy).toHaveBeenCalledTimes(1);
  }
});
