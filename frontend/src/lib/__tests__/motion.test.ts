import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useParallax, usePointerParallax, useTilt } from '../motion';
import type { Tier } from '../tier';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const REDUCED = '(prefers-reduced-motion: reduce)';
const FINE = '(pointer: fine)';

let media: Record<string, boolean>;
const mediaListeners = new Set<() => void>();

function setMedia(query: string, matches: boolean) {
  media[query] = matches;
  act(() => mediaListeners.forEach((listener) => listener()));
}

function stubOrientation(requestPermission?: () => Promise<string>) {
  class FakeOrientationEvent extends Event {}
  if (requestPermission) Object.assign(FakeOrientationEvent, { requestPermission });
  vi.stubGlobal('DeviceOrientationEvent', FakeOrientationEvent);
}

let screenAngle: number;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
}
function show(visible: boolean) {
  setHidden(!visible);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const SETTLE_MS = 1000;

function tiltTo(beta: number | null, gamma: number | null) {
  act(() => void window.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma })));
}
function move(clientX: number, clientY: number, pointerType = 'mouse') {
  act(() => void window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX, clientY, pointerType })));
}

const motionListeners = () => {
  const live = new Map<string, Set<unknown>>();
  for (const type of ['pointermove', 'deviceorientation']) live.set(type, new Set());
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    live.get(type)?.add(listener);
    add(type, listener, options);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, options) => {
    live.get(type)?.delete(listener);
    remove(type, listener, options);
  });
  return () => [...live].filter(([, set]) => set.size > 0).map(([type]) => type);
};

beforeEach(() => {
  vi.useFakeTimers();
  setHidden(false);
  media = {};
  mediaListeners.clear();
  screenAngle = 0;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return media[query] ?? false;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }));
  vi.stubGlobal('screen', {
    orientation: {
      get angle() {
        return screenAngle;
      },
    },
  });
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 500);
  stubOrientation();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Pointer

test('test_pointer_maps_to_unit_range_and_eases', () => {
  const { result } = renderHook(() => usePointerParallax());
  move(1000, 0);
  expect(result.current).toEqual({ x: 0, y: 0 });
  advance(16);
  expect(result.current.x).toBeGreaterThan(0);
  expect(result.current.x).toBeLessThan(1);
  advance(SETTLE_MS);
  expect(result.current).toEqual({ x: 1, y: -1 });
  move(5000, 250);
  advance(SETTLE_MS);
  expect(result.current).toEqual({ x: 1, y: 0 });
});

test('test_touch_pointer_does_not_move_the_scene', () => {
  const { result } = renderHook(() => usePointerParallax());
  move(1000, 0, 'touch');
  expect(vi.getTimerCount()).toBe(0);
  expect(result.current).toEqual({ x: 0, y: 0 });
});

test('test_pointer_updates_once_per_frame_and_stops_when_settled', () => {
  let renders = 0;
  renderHook(() => {
    renders++;
    return usePointerParallax();
  });
  const before = renders;
  move(900, 100);
  move(1000, 0);
  move(950, 50);
  expect(vi.getTimerCount()).toBe(1);
  expect(renders).toBe(before);
  advance(16);
  expect(renders).toBe(before + 1);
  advance(SETTLE_MS);
  expect(vi.getTimerCount()).toBe(0);
});

test('test_pointer_pauses_while_hidden_and_resumes', () => {
  const { result } = renderHook(() => usePointerParallax());
  move(1000, 0);
  advance(16);
  const paused = result.current;
  show(false);
  expect(vi.getTimerCount()).toBe(0);
  advance(SETTLE_MS);
  expect(result.current).toBe(paused);
  show(true);
  advance(SETTLE_MS);
  expect(result.current).toEqual({ x: 1, y: -1 });
});

// Tilt

test('test_tilt_needs_permission_on_ios_until_tap', async () => {
  const ask = vi.fn(() => Promise.resolve('granted'));
  stubOrientation(ask);
  const listening = motionListeners();
  const { result } = renderHook(() => useTilt());
  advance(10_000);
  expect(result.current.state).toBe('needs-permission');
  expect(ask).not.toHaveBeenCalled();
  expect(listening()).toEqual([]);

  let pending!: Promise<void>;
  act(() => {
    pending = result.current.request();
    // iOS rejects the call unless it happens inside the tap itself.
    expect(ask).toHaveBeenCalledTimes(1);
  });
  await act(() => pending);
  expect(result.current.state).toBe('idle');
  tiltTo(40, 0);
  expect(result.current.state).toBe('active');
});

test('test_tilt_denied_falls_back_to_drift', async () => {
  stubOrientation(() => Promise.resolve('denied'));
  const { result } = renderHook(() => useTilt());
  await act(() => result.current.request());
  expect(result.current.state).toBe('denied');
  const seen: number[] = [];
  for (let i = 0; i < 40; i++) {
    advance(1000);
    seen.push(result.current.x);
    expect(Math.abs(result.current.x)).toBeLessThanOrEqual(0.3);
    expect(Math.abs(result.current.y)).toBeLessThanOrEqual(0.3);
  }
  expect(Math.max(...seen)).toBeGreaterThan(0.05);
  expect(Math.min(...seen)).toBeLessThan(-0.05);
});

test.each([
  ['rejects', () => Promise.reject(new Error('no gesture'))],
  [
    'throws',
    (): Promise<string> => {
      throw new Error('no gesture');
    },
  ],
])('test_tilt_permission_that_%s_is_denied', async (_how, ask) => {
  stubOrientation(ask);
  const { result } = renderHook(() => useTilt());
  await act(() => result.current.request());
  expect(result.current.state).toBe('denied');
});

test('test_tilt_without_readings_is_unsupported_and_drifts', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(null, null);
  advance(1400);
  expect(result.current.state).toBe('idle');
  advance(200);
  expect(result.current.state).toBe('unsupported');
  advance(3000);
  expect(result.current.x).not.toBe(0);
});

test('test_tilt_without_the_api_is_unsupported', () => {
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  const { result } = renderHook(() => useTilt());
  expect(result.current.state).toBe('unsupported');
  advance(3000);
  expect(result.current.x).not.toBe(0);
});

test('test_tilt_late_reading_replaces_drift', () => {
  const { result } = renderHook(() => useTilt());
  advance(5000);
  tiltTo(40, 0);
  expect(result.current.state).toBe('active');
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 0, y: 0 });
  expect(vi.getTimerCount()).toBe(0);
});

test('test_tilt_first_reading_is_neutral', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(45, 0);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ state: 'active', x: 0, y: 0 });
  tiltTo(60, 0);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(0);
  expect(result.current.y).toBeCloseTo(0.5);
});

test('test_tilt_single_axis_equals_gamma', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(0, 5);
  tiltTo(0, 20);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(0.5);
  expect(result.current.y).toBeCloseTo(0);
});

test('test_tilt_values_clamped_to_unit_range', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(0, 0);
  tiltTo(40, -70);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: -1, y: 1 });
});

test('test_tilt_handles_beta_wrap_around', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(175, 0);
  tiltTo(-170, 0);
  advance(SETTLE_MS);
  expect(result.current.y).toBeCloseTo(0.5);
});

// 15 degrees of beta and 6 of gamma, seen from each screen rotation.
test.each([
  [0, 0.2, 0.5],
  [90, 0.5, -0.2],
  [180, -0.2, -0.5],
  [270, -0.5, 0.2],
])('test_tilt_follows_screen_rotation (%s degrees)', (angle, x, y) => {
  screenAngle = angle;
  const { result } = renderHook(() => useTilt());
  tiltTo(0, 0);
  tiltTo(15, 6);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(x, 1);
  expect(result.current.y).toBeCloseTo(y, 1);
});

test('test_tilt_uses_window_orientation_without_screen_orientation', () => {
  vi.stubGlobal('screen', {});
  vi.stubGlobal('orientation', -90);
  const { result } = renderHook(() => useTilt());
  tiltTo(0, 0);
  tiltTo(15, 6);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(-0.5, 1);
  expect(result.current.y).toBeCloseTo(0.2, 1);
});

test('test_tilt_recalibrates_when_orientation_changes', () => {
  const { result } = renderHook(() => useTilt());
  tiltTo(0, 0);
  tiltTo(30, 0);
  advance(SETTLE_MS);
  screenAngle = 90;
  tiltTo(10, -40);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 0, y: 0 });
});

test('test_tilt_pauses_while_hidden', () => {
  const listening = motionListeners();
  const { result } = renderHook(() => useTilt());
  show(false);
  expect(listening()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  advance(10_000);
  expect(result.current.state).toBe('idle');
  show(true);
  advance(2000);
  expect(result.current.state).toBe('unsupported');
  show(false);
  expect(vi.getTimerCount()).toBe(0);
});

// Euler angles jump near upright although the device barely moved.

test('test_tilt_landscape_pitch_past_vertical_does_not_swing_sideways', () => {
  screenAngle = 90;
  const { result } = renderHook(() => useTilt());
  // Landscape, 10 degrees short of upright, then 20 degrees further.
  tiltTo(2, -80);
  tiltTo(178, 80);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(0);
  expect(result.current.y).toBeCloseTo(20 / 30);
});

test('test_tilt_upright_portrait_small_roll_stays_small', () => {
  const { result } = renderHook(() => useTilt());
  // Nearly upright, then turned 3 degrees like a steering wheel.
  tiltTo(88, 0);
  tiltTo(86.39, 56.31);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(0.1);
  expect(result.current.y).toBeCloseTo(0);
});

test('test_tilt_late_sensor_eases_from_the_drift_position', () => {
  const { result } = renderHook(() => useTilt());
  advance(2000);
  advance(3000);
  const { x, y } = result.current;
  expect(x).toBeGreaterThan(0.05);
  tiltTo(40, 0);
  expect(result.current).toMatchObject({ state: 'active', x, y });
  advance(16);
  expect(result.current.x).toBeGreaterThan(x * 0.7);
  expect(result.current.x).toBeLessThan(x);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 0, y: 0 });
});

test('test_parallax_eases_from_the_pointer_position_to_tilt', () => {
  media = { [FINE]: true };
  const { result } = renderHook(() => useParallax('high'));
  move(1000, 0);
  advance(SETTLE_MS);
  tiltTo(40, 0);
  expect(result.current).toMatchObject({ x: 1, y: -1, tilt: { state: 'active' } });
  advance(16);
  expect(result.current.x).toBeGreaterThan(0.7);
  expect(result.current.x).toBeLessThan(1);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 0, y: 0 });
});

test('test_drift_stays_a_single_loop_after_hide_and_show', () => {
  const { result } = renderHook(() => useTilt());
  advance(2000);
  advance(3000);
  show(false);
  expect(vi.getTimerCount()).toBe(0);
  show(true);
  advance(2000);
  advance(1000);
  expect(vi.getTimerCount()).toBe(1);
  expect(result.current.x).not.toBe(0);
});

// Merged

test.each<[string, Tier, boolean]>([
  ['low tier', 'low', false],
  ['reduced motion', 'high', true],
])('test_parallax_is_zero_in_low_tier (%s)', async (_name, tier, reduced) => {
  const ask = vi.fn(() => Promise.resolve('granted'));
  media = { [REDUCED]: reduced, [FINE]: true };
  for (const permission of [undefined, ask]) {
    stubOrientation(permission);
    const listening = motionListeners();
    const { result, unmount } = renderHook(() => useParallax(tier));
    await act(() => result.current.tilt.request());
    move(1000, 0);
    tiltTo(0, 0);
    tiltTo(30, 30);
    expect(listening()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    advance(5000);
    expect(result.current).toMatchObject({ x: 0, y: 0, tilt: { state: 'idle' } });
    unmount();
  }
  expect(ask).not.toHaveBeenCalled();
});

test('test_parallax_reacts_to_reduced_motion_changes', () => {
  const listening = motionListeners();
  const { result } = renderHook(() => useParallax('high'));
  tiltTo(0, 0);
  tiltTo(40, 60);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 1, y: 1 });
  setMedia(REDUCED, true);
  expect(result.current).toMatchObject({ x: 0, y: 0 });
  expect(listening()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  setMedia(REDUCED, false);
  expect(listening()).toEqual(['deviceorientation']);
  expect(result.current).toMatchObject({ x: 0, y: 0, tilt: { state: 'idle' } });
});

test('test_parallax_uses_the_mouse_without_drift_on_desktop', () => {
  media = { [FINE]: true };
  const { result } = renderHook(() => useParallax('high'));
  advance(5000);
  expect(result.current).toMatchObject({ x: 0, y: 0, tilt: { state: 'unsupported' } });
  expect(vi.getTimerCount()).toBe(0);
  move(1000, 0);
  advance(SETTLE_MS);
  expect(result.current).toMatchObject({ x: 1, y: -1 });
});

test('test_parallax_prefers_active_tilt_over_the_mouse', () => {
  media = { [FINE]: true };
  const listening = motionListeners();
  const { result } = renderHook(() => useParallax('medium'));
  tiltTo(0, 0);
  tiltTo(0, 15);
  move(0, 0);
  advance(SETTLE_MS);
  expect(result.current.x).toBeCloseTo(0.5);
  expect(result.current.y).toBe(0);
  expect(listening()).toEqual(['deviceorientation']);
});

test('test_parallax_button_and_motion_share_state', async () => {
  const ask = vi.fn(() => Promise.resolve('denied'));
  stubOrientation(ask);
  const { result } = renderHook(() => useParallax('high'));
  advance(5000);
  expect(result.current.tilt.state).toBe('needs-permission');
  expect(ask).not.toHaveBeenCalled();
  await act(() => result.current.tilt.request());
  advance(3000);
  expect(result.current.tilt.state).toBe('denied');
  expect(result.current.x).not.toBe(0);
});

test('test_parallax_works_without_match_media', () => {
  vi.stubGlobal('matchMedia', undefined);
  const { result } = renderHook(() => useParallax('high'));
  tiltTo(0, 0);
  tiltTo(0, 40);
  advance(SETTLE_MS);
  expect(result.current.x).toBe(1);
});

test('test_parallax_cleans_up_in_strict_mode', () => {
  const listening = motionListeners();
  const removed = vi.spyOn(document, 'removeEventListener');
  const added = vi.spyOn(document, 'addEventListener');
  const { result, unmount } = renderHook(() => useParallax('high'), { wrapper: StrictMode });
  advance(3000);
  expect(result.current.tilt.state).toBe('unsupported');
  advance(1000);
  expect(result.current.x).not.toBe(0);
  // One drift loop, not one per StrictMode effect run.
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(listening()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  expect(mediaListeners.size).toBe(0);
  const visibility = (calls: unknown[][]) => calls.filter(([type]) => type === 'visibilitychange').length;
  expect(visibility(removed.mock.calls)).toBe(visibility(added.mock.calls));
});
