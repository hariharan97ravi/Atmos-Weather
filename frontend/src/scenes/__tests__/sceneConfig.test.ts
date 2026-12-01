import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Condition } from '../../lib/api';
import { createField, stepSeconds, drawField } from '../layers/particles';
import css from '../scene.css?raw';
import { SceneCanvas, type SceneCanvasProps } from '../SceneCanvas';
import { sceneFor, twilightPhase, TWILIGHT_TINTS } from '../sceneConfig';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const CONDITIONS = Object.keys({
  clear: 0,
  partly_cloudy: 0,
  cloudy: 0,
  fog: 0,
  drizzle: 0,
  rain: 0,
  heavy_rain: 0,
  thunderstorm: 0,
  snow: 0,
  wind: 0,
  extreme_heat: 0,
} satisfies Record<Condition, 0>) as Condition[];

const ALL = CONDITIONS.flatMap((c) => [sceneFor(c, true), sceneFor(c, false)]);
const REDUCED = '(prefers-reduced-motion: reduce)';

let reduced: boolean;
let finePointer: boolean;
const mediaListeners = new Set<() => void>();
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let requested: number;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** Enough of a 2D context for the particle loop to run. */
function fakeContext() {
  const gradient = { addColorStop: vi.fn() };
  const methods = ['setTransform', 'clearRect', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'closePath', 'fill', 'stroke'];
  return {
    ...Object.fromEntries(methods.map((name) => [name, vi.fn()])),
    createRadialGradient: vi.fn(() => gradient),
  } as unknown as CanvasRenderingContext2D;
}
const withContext = (context: CanvasRenderingContext2D | null) =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => context) as never);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  reduced = false;
  finePointer = true;
  frames = new Map();
  nextFrame = 0;
  requested = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    requested++;
    frames.set(++nextFrame, cb);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id));
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      // A desktop: a mouse and no tilt sensor, so the only timers and idle frames are the scene's own.
      return query === REDUCED ? reduced : query === '(pointer: fine)' && finePointer;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }));
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  withContext(null);
});
afterEach(() => {
  cleanup();
  setHidden(false);
  mediaListeners.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** An iOS-like sensor that asks first. */
const stubPermission = () => {
  const requestPermission = vi.fn(() => new Promise<string>(() => {}));
  vi.stubGlobal('DeviceOrientationEvent', Object.assign(class extends Event {}, { requestPermission }));
  return requestPermission;
};

const props = (over: Partial<SceneCanvasProps> = {}): SceneCanvasProps => ({
  condition: 'rain',
  isDay: true,
  tier: 'high',
  ...over,
});
const mount = (over: Partial<SceneCanvasProps> = {}) => {
  const view = render(createElement(SceneCanvas, props(over)), { wrapper: StrictMode });
  return {
    ...view,
    update: (next: Partial<SceneCanvasProps>) => view.rerender(createElement(SceneCanvas, props(next))),
  };
};
const scenes = (el: HTMLElement) => [...el.querySelectorAll('[data-scene]')].map((s) => s.getAttribute('data-scene'));

test('test_every_condition_has_day_and_night_scene', () => {
  expect(ALL).toHaveLength(22);
  for (const spec of ALL) {
    expect(spec.gradient.length, spec.id).toBeGreaterThanOrEqual(2);
    expect(spec.layers.length, spec.id).toBeGreaterThan(0);
    expect(['light', 'dark']).toContain(spec.sky);
  }
  const looks = ALL.map(({ gradient, layers, particle }) => JSON.stringify({ gradient, layers, particle }));
  expect(new Set(looks).size).toBe(22);
  expect(new Set(ALL.map((s) => s.id)).size).toBe(22);
  expect(sceneFor('clear', true).particle?.kind).toBe('rays');
  expect(sceneFor('clear', false).particle?.kind).toBe('stars');
  expect(sceneFor('clear', false).sky).toBe('dark');
  expect(sceneFor('snow', true).particle?.kind).toBe('snow');
  expect(sceneFor('wind', true).particle?.kind).toBe('wind');
  expect(sceneFor('extreme_heat', true).particle?.kind).toBe('embers');
  expect(sceneFor('thunderstorm', true).layers.some((l) => l.kind === 'lightning')).toBe(true);
  expect(sceneFor('fog', true).layers.some((l) => l.kind === 'fog')).toBe(true);
  const rain = (['drizzle', 'rain', 'heavy_rain'] as const).map((c) => sceneFor(c, true).particle?.count.high ?? 0);
  expect(rain).toEqual([...rain].sort((a, b) => a - b));
  expect(new Set(rain).size).toBe(3);
});

test('test_unknown_condition_falls_back_to_cloudy', () => {
  expect(sceneFor('hail' as Condition, true)).toBe(sceneFor('cloudy', true));
  expect(sceneFor('toString' as Condition, false)).toBe(sceneFor('cloudy', false));
});

test('test_low_tier_has_no_particles', () => {
  for (const spec of ALL) expect(spec.particle?.count.low ?? 0, spec.id).toBe(0);
  const added = vi.spyOn(window, 'addEventListener');
  for (const condition of ['clear', 'thunderstorm'] as const) {
    const { container, unmount } = mount({ condition, tier: 'low' });
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('[data-layer]')).toBeNull();
    expect(scenes(container)).toEqual([`${condition}-day`]);
    unmount();
  }
  expect(requested).toBe(0);
  expect(added.mock.calls.map(([type]) => type)).toEqual([]);
});

test('test_particle_count_scales_with_tier', () => {
  const withParticles = ALL.filter((s) => s.particle);
  expect(withParticles.length).toBeGreaterThan(10);
  for (const { id, particle } of withParticles) {
    expect(particle!.count.medium, id).toBeGreaterThan(0);
    expect(particle!.count.high, id).toBeGreaterThan(particle!.count.medium);
  }
});

test('test_scene_crossfades_between_conditions', () => {
  const view = mount();
  expect(scenes(view.container)).toEqual(['rain-day']);
  view.update({ condition: 'snow' });
  expect(scenes(view.container)).toEqual(['rain-day', 'snow-day']);
  advance(599);
  expect(scenes(view.container)).toEqual(['rain-day', 'snow-day']);
  advance(1);
  expect(scenes(view.container)).toEqual(['snow-day']);
  view.update({ condition: 'snow', isDay: false });
  expect(scenes(view.container)).toEqual(['snow-day', 'snow-night']);
  expect(css).toMatch(/scene-in 600ms/);
});

test('test_rapid_changes_keep_two_layers_and_one_timer', () => {
  const view = mount();
  for (const condition of ['snow', 'fog', 'clear', 'rain', 'wind'] as const) {
    view.update({ condition });
    expect(scenes(view.container).length).toBe(2);
    // The bottom layer must be opaque, or the page shows through mid-fade.
    const [bottom, top] = view.container.querySelectorAll('[data-scene]');
    expect(bottom!.classList.contains('scene-enter'), `under ${condition}`).toBe(false);
    expect(top!.classList.contains('scene-enter')).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    advance(100);
  }
  advance(600);
  expect(scenes(view.container)).toEqual(['wind-day']);
  expect(view.container.querySelector('.scene-enter')).toBeNull();
  // Backstop: even with no layer painted, white text stays on a dark colour.
  expect(css).toMatch(/\.scene \{[^}]*background-color: #[0-9a-f]{6};/);
  view.update({ condition: 'fog' });
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test('test_only_incoming_scene_runs_particles_and_unmount_stops_them', () => {
  withContext(fakeContext());
  const view = mount();
  expect(frames.size).toBe(1);
  view.update({ condition: 'snow' });
  expect(view.container.querySelectorAll('canvas')).toHaveLength(2);
  expect(frames.size).toBe(1);
  view.unmount();
  expect(frames.size).toBe(0);
});

test('test_particles_pause_when_tab_hidden', () => {
  withContext(fakeContext());
  mount();
  expect(frames.size).toBe(1);
  setHidden(true);
  expect(frames.size).toBe(0);
  setHidden(false);
  expect(frames.size).toBe(1);
});

test('test_canvas_caps_pixel_ratio_and_follows_resize', () => {
  withContext(fakeContext());
  vi.stubGlobal('devicePixelRatio', 3);
  let width = 400;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const canvas = mount().container.querySelector('canvas')!;
  expect([canvas.width, canvas.height]).toEqual([800, 1600]);
  width = 900;
  act(() => void window.dispatchEvent(new Event('resize')));
  expect(canvas.width).toBe(1800);
});

test('test_missing_2d_context_is_safe', () => {
  const { container } = mount();
  expect(container.querySelector('canvas')).not.toBeNull();
  expect(frames.size).toBe(0);
});

test('test_motion_is_time_based_and_delta_is_clamped', () => {
  expect(stepSeconds(undefined, 5000)).toBe(0);
  expect(stepSeconds(1000, 1016)).toBeCloseTo(0.016);
  expect(stepSeconds(1000, 61_000)).toBe(0.05);
  const spec = sceneFor('rain', true).particle!;
  const a = createField(20);
  const b = { ...a, data: a.data.slice() };
  const context = fakeContext();
  drawField(context, spec, a, 400, 800, 1 / 60, 1);
  drawField(context, spec, b, 400, 800, 1 / 120, 1);
  drawField(context, spec, b, 400, 800, 1 / 120, 1);
  a.data.forEach((value, i) => expect(b.data[i]).toBeCloseTo(value, 5));
});

test('test_reduced_motion_is_live_and_removes_effects', () => {
  const { container } = mount({ condition: 'thunderstorm' });
  expect(container.querySelector('canvas')).not.toBeNull();
  expect(container.querySelector('[data-layer="lightning"]')).not.toBeNull();
  reduced = true;
  act(() => mediaListeners.forEach((listener) => listener()));
  expect(container.querySelector('canvas')).toBeNull();
  expect(container.querySelector('[data-layer]')).toBeNull();
  expect(frames.size).toBe(0);
  expect(css).toMatch(/prefers-reduced-motion: reduce/);
});

test('test_scene_is_decorative_and_motion_button_requests_inside_the_tap', () => {
  finePointer = false;
  const requestPermission = stubPermission();
  const { container } = mount();
  expect(container.querySelector('.scene')?.getAttribute('aria-hidden')).toBe('true');
  const button = screen.getByRole('button', { name: 'Allow motion' });
  expect(button.closest('[aria-hidden]')).toBeNull();
  fireEvent.click(button);
  // Synchronous: iOS rejects the call once the tap handler has returned.
  expect(requestPermission).toHaveBeenCalledTimes(1);
});

test('test_no_motion_button_with_a_mouse_even_if_the_browser_asks_permission', () => {
  // Desktop Chromium has requestPermission too, but the mouse already drives the parallax.
  stubPermission();
  mount();
  expect(screen.queryByRole('button')).toBeNull();
});

test('test_no_motion_button_without_a_permission_prompt', () => {
  mount();
  expect(screen.queryByRole('button')).toBeNull();
});

test('test_lightning_is_subtle_and_under_three_flashes_per_second', () => {
  const duration = Number(css.match(/animation: scene-lightning (\d+)s/)?.[1]);
  const body = css.match(/@keyframes scene-lightning \{([\s\S]*?)\n\}/)![1]!;
  const peaks = [...body.matchAll(/([\d.]+)% \{[^}]*?opacity: ([\d.]+)/g)]
    .map((m) => ({ at: Number(m[1]), level: Number(m[2]) }))
    .filter((peak) => peak.level > 0);
  expect(duration).toBeGreaterThanOrEqual(8);
  expect(peaks.length).toBeGreaterThan(0);
  expect(peaks.length).toBeLessThanOrEqual(3);
  for (const peak of peaks) expect(peak.level).toBeLessThanOrEqual(0.4);
  peaks.slice(1).forEach((peak, i) => expect(((peak.at - peaks[i]!.at) / 100) * duration).toBeGreaterThan(1));
});

test('test_white_text_passes_contrast_on_every_sky', () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const contrast = (colour: number[]) => {
    const [r, g, b] = colour.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05);
  };
  const under = (colour: number[], scrim: number) => colour.map((v, i) => v * (1 - scrim) + [4, 10, 24][i]! * scrim);
  for (const spec of ALL) {
    for (const stop of spec.gradient) {
      expect(contrast(under(rgb(stop.color), spec.scrim)), `${spec.id} ${stop.color}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  // Tints sit on top of the sky, so each must itself be dark enough.
  for (const tint of Object.values(TWILIGHT_TINTS)) expect(contrast(rgb(tint))).toBeGreaterThanOrEqual(4.5);
});

test('test_twilight_phase_window', () => {
  const at = (time: string) => new Date(`2026-06-01T${time}Z`);
  const sunrise = at('06:00:00');
  const sunset = at('20:00:00');
  const phase = (time: string) => twilightPhase(at(time), sunrise, sunset);
  expect(phase('05:19:59')).toBeNull();
  expect(phase('05:20:00')).toBe('dawn');
  expect(phase('06:40:00')).toBe('dawn');
  expect(phase('06:40:01')).toBeNull();
  expect(phase('19:20:00')).toBe('dusk');
  expect(phase('20:40:00')).toBe('dusk');
  expect(phase('12:00:00')).toBeNull();
  const bad = new Date('nope');
  expect(twilightPhase(bad, sunrise, sunset)).toBeNull();
  expect(twilightPhase(at('06:00:00'), bad, null)).toBeNull();
  expect(twilightPhase(at('06:00:00'), null, null)).toBeNull();
  expect(twilightPhase(at('20:00:00'), bad, sunset)).toBe('dusk');
  // A very short day: the nearer event wins.
  expect(twilightPhase(at('12:25:00'), at('12:00:00'), at('12:30:00'))).toBe('dusk');
});

test('test_twilight_prop_eases_in_a_tint', () => {
  const view = mount({ tier: 'medium' });
  const on = () => [...view.container.querySelectorAll('[data-tint][data-on="true"]')].map((t) => t.getAttribute('data-tint'));
  expect(on()).toEqual([]);
  view.update({ twilight: 'dusk' });
  expect(on()).toEqual(['dusk']);
  view.update({ twilight: null });
  expect(on()).toEqual([]);
  expect(css).toMatch(/\.scene-tint[\s\S]*?transition: opacity/);
});
